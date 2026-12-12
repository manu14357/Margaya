import {
  isSmtpConfigured,
  sendSupplierQuoteRequestEmail,
  supplierQuoteRequestSubject,
} from "@margaya/email";
import { and, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  rfqTable,
  supplierContactTable,
  supplierQuoteLineTable,
  supplierQuoteTable,
  userTable,
} from "../database/schema";
import { pickLocale } from "../project-template/text";
import { limitSupplierEmails } from "../purchasing/platform";
import { SUPPLIER_QUOTE_RECORD_TYPE } from "../purchasing/types";
import { createShareLink } from "../share-link/service";
import { loadSupplier } from "../supplier/lookup";
import {
  assertTransition,
  type PostingContext,
  type Transaction,
} from "../utils/posting";
import {
  announce,
  assertUsableSupplier,
  lockQuote,
  lockRfq,
  lockRfqQuotes,
  type QuoteRow,
  quoteHistory,
  rfqHistory,
} from "./core";
import { renderRequestPdf } from "./pdf";
import { assertQuoteAction } from "./quotes";
import { copyRequestLines, requestLines } from "./rfqs";
import { runWrite } from "./run";
import { rfqMachine } from "./status";

// Asking suppliers: every quote gets a private link, shown once in the
// answer, and, when wanted, an email with it and the request as a PDF. The links are made in the same
// transaction as the status; emails go out after the commit, so a failed one
// never undoes the sending and the buyer can still copy the link.

type Actor = { workspaceId: string; userId: string };

export type SentQuote = {
  quoteId: string;
  quoteNumber: string;
  supplierName: string;
  url: string;
  expiresAt: Date;
  email: {
    to: string | null;
    /** off: nobody asked for an email, or this server sends none. */
    status: "sent" | "failed" | "no_address" | "off";
  };
};

type Outgoing = Omit<SentQuote, "email"> & {
  to: string | null;
  contactName: string | null;
};

/** The contact's own address, else the supplier's. */
async function recipientOf(tx: Transaction, quote: QuoteRow) {
  const supplier = await loadSupplier(tx, quote.workspaceId, quote.supplierId);
  const [contact] = quote.contactId
    ? await tx
        .select({
          name: supplierContactTable.name,
          email: supplierContactTable.email,
        })
        .from(supplierContactTable)
        .where(eq(supplierContactTable.id, quote.contactId))
        .limit(1)
    : [];
  return {
    supplierName: supplier.name,
    contactName: contact?.name ?? null,
    to: contact?.email || supplier.email || null,
  };
}

/** Moves a quote to "requested" and makes its link. */
async function requestQuote(
  context: PostingContext,
  quote: QuoteRow,
  userId: string,
): Promise<Outgoing> {
  const { tx } = context;
  await assertUsableSupplier(tx, quote.workspaceId, quote.supplierId);
  const recipient = await recipientOf(tx, quote);
  // Asking again doesn't throw away an answer.
  if (quote.status === "draft" || quote.status === "declined") {
    await tx
      .update(supplierQuoteTable)
      .set({ status: "requested", declineReason: null })
      .where(eq(supplierQuoteTable.id, quote.id));
    await quoteHistory(tx, quote, "status_changed", userId, {
      status: { from: quote.status, to: "requested" },
    });
  }
  const link = await createShareLink(context, {
    workspaceId: quote.workspaceId,
    userId,
    kind: "supplier_quote",
    recordType: SUPPLIER_QUOTE_RECORD_TYPE,
    recordId: quote.id,
    recipientName: recipient.contactName ?? recipient.supplierName,
    recipientEmail: recipient.to,
  });
  announce(context, { quote });
  return {
    quoteId: quote.id,
    quoteNumber: quote.number,
    supplierName: recipient.supplierName,
    url: link.url,
    expiresAt: link.expiresAt,
    to: recipient.to,
    contactName: recipient.contactName,
  };
}

async function emailQuotes(
  input: Actor & {
    email: boolean;
    number: string;
    title: string;
    dueDate: string | null;
    note: string | null;
  },
  outgoing: readonly Outgoing[],
): Promise<SentQuote[]> {
  const on = input.email && isSmtpConfigured();
  const [[sender], company] = on
    ? await Promise.all([
        db
          .select({ email: userTable.email, locale: userTable.locale })
          .from(userTable)
          .where(eq(userTable.id, input.userId))
          .limit(1),
        loadCompanyProfile(db, input.workspaceId),
      ])
    : [[], null];
  return Promise.all(
    outgoing.map(async ({ to, contactName, ...sent }): Promise<SentQuote> => {
      if (!on || !company) return { ...sent, email: { to, status: "off" } };
      if (!to) return { ...sent, email: { to, status: "no_address" } };
      const copy = { company: company.displayName, number: input.number };
      const locale = sender?.locale ?? null;
      try {
        // Before the mail is counted: a page that can't be made costs none.
        const pdf = await renderRequestPdf({
          workspaceId: input.workspaceId,
          quoteId: sent.quoteId,
          locale: pickLocale({ userLocale: locale }),
        });
        await limitSupplierEmails(input.workspaceId);
        const result = await sendSupplierQuoteRequestEmail(
          to,
          supplierQuoteRequestSubject(locale, copy),
          {
            ...copy,
            title: input.title,
            contactName,
            dueDate: input.dueDate,
            note: input.note,
            url: sent.url,
            expiresAt: sent.expiresAt,
            locale,
          },
          {
            replyTo: company.email ?? sender?.email,
            attachments: [
              {
                filename: pdf.fileName,
                content: pdf.bytes,
                contentType: "application/pdf",
              },
            ],
          },
        );
        return {
          ...sent,
          email: { to, status: result?.success === false ? "failed" : "sent" },
        };
      } catch (error) {
        // The error may quote the message, which holds the link: log only
        // what kind of failure it was.
        console.warn(
          `Quote request ${sent.quoteNumber}: the email was not sent (${error instanceof Error ? error.name : "error"})`,
        );
        return { ...sent, email: { to, status: "failed" } };
      }
    }),
  );
}

/** Sends a draft request to every supplier on it. Runs once. */
export async function sendRfq(
  input: Actor & { rfqId: string; email: boolean },
): Promise<SentQuote[]> {
  const { rfq, outgoing } = await runWrite(
    "Sending a request",
    async (context) => {
      const { tx } = context;
      const rfq = await lockRfq(tx, input.workspaceId, input.rfqId);
      const status = assertTransition(rfqMachine, rfq.status, "send");
      const lines = await requestLines(tx, rfq);
      const quotes = await lockRfqQuotes(tx, rfq.id);
      if (lines.length === 0) {
        throw new HTTPException(422, {
          message: "Add at least one line first",
        });
      }
      if (quotes.length === 0) {
        throw new HTTPException(422, {
          message: "Add at least one supplier first",
        });
      }
      await tx
        .update(rfqTable)
        .set({ status, sentAt: new Date() })
        .where(eq(rfqTable.id, rfq.id));
      const sent: Outgoing[] = [];
      for (const quote of quotes) {
        await copyRequestLines(tx, quote, lines);
        sent.push(await requestQuote(context, quote, input.userId));
      }
      await rfqHistory(tx, rfq, "status_changed", input.userId, {
        status: { from: rfq.status, to: status },
        suppliers: quotes.length,
      });
      announce(context, { rfq });
      return { rfq, outgoing: sent };
    },
  );
  return emailQuotes(
    {
      ...input,
      number: rfq.number,
      title: rfq.title,
      dueDate: rfq.dueDate,
      note: rfq.supplierNotes,
    },
    outgoing,
  );
}

/** Asks one supplier, or asks again: a new link, and an email with it. */
export async function sendQuote(
  input: Actor & { quoteId: string; email: boolean },
): Promise<SentQuote> {
  const { outgoing, quote, rfq } = await runWrite(
    "Sending a quote",
    async (context) => {
      const { tx } = context;
      const locked = await lockQuote(tx, input.workspaceId, input.quoteId);
      assertQuoteAction("send", locked.quote, locked.rfq);
      const [line] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(supplierQuoteLineTable)
        .where(
          and(
            eq(supplierQuoteLineTable.quoteId, locked.quote.id),
            eq(supplierQuoteLineTable.workspaceId, input.workspaceId),
          ),
        );
      if (!line?.count) {
        throw new HTTPException(422, {
          message: "Add at least one line first",
        });
      }
      const sent = await requestQuote(context, locked.quote, input.userId);
      announce(context, { rfq: locked.rfq });
      return { ...locked, outgoing: sent };
    },
  );
  const [sent] = await emailQuotes(
    {
      ...input,
      number: rfq?.number ?? quote.number,
      title: rfq?.title ?? quote.number,
      dueDate: rfq?.dueDate ?? null,
      note: rfq?.supplierNotes ?? null,
    },
    [outgoing],
  );
  if (!sent) throw new Error("The quote was not sent");
  return sent;
}
