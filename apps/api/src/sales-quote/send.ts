import { compareDecimal } from "@margaya/apps";
import { isSmtpConfigured, sendSupplierOrderEmail } from "@margaya/email";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import { customerProblems, loadCustomer } from "../customer/service";
import db from "../database";
import {
  customerContactTable,
  itemTable,
  postingKeyTable,
  salesQuoteTable,
  userTable,
} from "../database/schema";
import type { PdfPaper } from "../pdf/spec";
import { pdfTranslator } from "../pdf/text";
import { salesSettings } from "../sales/settings";
import { SALES_EVENTS, SALES_QUOTE_RECORD_TYPE } from "../sales/types";
import { createShareLink, revokeShareLinks } from "../share-link/service";
import { shiftDate } from "../utils/calendar-date";
import { emailAddresses } from "../utils/document-email";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
  type Transaction,
} from "../utils/posting";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import {
  announceQuote,
  assertQuoteAllows,
  type LockedQuote,
  loadQuote,
  onQuote,
  publishQuoteEvent,
  type QuoteCall,
  type QuoteRow,
  quoteAcknowledged,
  quoteHistory,
  quoteLabel,
} from "./core";
import { quoteRuleProblems } from "./lines";
import { renderQuotePdf } from "./pdf";
import { quoteLinkDays } from "./share";
import { buildQuoteSnapshot } from "./snapshot";

// Sending a quote fixes what it says: from here the customer's page, the PDF
// and the order read the snapshot. It can go out by email with its PDF, as a
// private link, or just be marked as sent.
//
// A mail can't be taken back, so the transaction that claims it comes first
// and only its winner sends; a second press finds the key and sends nothing.

const EMAIL_OFF = "Email isn't set up on this server";
const MAIL_REFUSED = "The mail server didn't take the email";

const QUOTE_EMAILS = createRateLimiter({
  name: "sales-quote-email",
  windowSeconds: 60 * 60,
  max: 200,
});

export type QuoteEmail = {
  to: readonly string[];
  cc?: readonly string[];
  subject: string;
  message: string;
  /** Add the private link to the quote's page. */
  includeLink: boolean;
  locale: string;
  paper?: PdfPaper;
};
type Sender = QuoteCall & { userId: string };
type Link = { id: string; url: string; expiresAt: Date };

/** What stands in the way of sending, and what to think about first. */
export async function sendProblems(
  tx: Transaction,
  { quote, lines, today }: LockedQuote,
): Promise<PostingProblem[]> {
  const customer = await loadCustomer(tx, quote.workspaceId, quote.customerId);
  const problems = customerProblems(customer, "draft");
  const add = (
    severity: PostingProblem["severity"],
    code: string,
    message: string,
    line?: { id: string; description: string },
  ) =>
    problems.push({
      severity,
      code,
      message,
      ...(line
        ? {
            values: { line: line.description },
            target: { type: "sales_quote_line", id: line.id },
          }
        : {}),
    });

  const quoted = lines.filter((line) => !line.noQuote);
  if (quoted.length === 0) {
    add("block", "quote_no_lines", "Add a line with a price first.");
  }
  if (quote.expiresOn && quote.expiresOn < today) {
    add(
      "block",
      "quote_past_date",
      "The quote's last day has passed. Choose a later day.",
    );
  }
  const itemIds = [...new Set(quoted.flatMap((line) => line.itemId ?? []))];
  const inactive = new Set(
    itemIds.length === 0
      ? []
      : (
          await tx
            .select({ id: itemTable.id })
            .from(itemTable)
            .where(
              and(inArray(itemTable.id, itemIds), eq(itemTable.active, false)),
            )
        ).map((row) => row.id),
  );
  for (const line of quoted) {
    if (line.itemId && inactive.has(line.itemId)) {
      add(
        "block",
        "quote_item_inactive",
        `${line.description} is not in use. Remove it or turn the item back on.`,
        line,
      );
    }
    if (line.breaks.some((entry) => entry.priceSource === null)) {
      add(
        "block",
        "quote_line_unpriced",
        `${line.description} has no price yet.`,
        line,
      );
    } else if (
      line.breaks.some((entry) => compareDecimal(entry.unitPrice, "0") === 0)
    ) {
      add(
        "warn",
        "quote_line_free",
        `${line.description} has the price 0.`,
        line,
      );
    }
  }
  return [...problems, ...(await quoteRuleProblems(tx, customer, lines))];
}

async function linkTo(
  context: PostingContext,
  quote: QuoteRow,
  today: string,
  userId: string,
  email: string | null,
): Promise<Link> {
  const { shareLinkDays } = await salesSettings(context.tx, quote.workspaceId);
  return createShareLink(context, {
    workspaceId: quote.workspaceId,
    userId,
    kind: "sales_quote",
    recordType: SALES_QUOTE_RECORD_TYPE,
    recordId: quote.id,
    recipientEmail: email,
    expiresInDays: quoteLinkDays(shareLinkDays, today, quote.expiresOn),
  });
}

function recipientsOf(email: QuoteEmail): string {
  return emailAddresses(email.to, email.cc).to;
}

/** Who gets a copy, in the history only when somebody did. */
function copiesOf(email: QuoteEmail): { cc?: string } {
  const { cc } = emailAddresses(email.to, email.cc);
  return cc ? { cc } : {};
}

function assertEmailOn() {
  if (isSmtpConfigured()) return;
  assertPreflight([
    { code: "email_off", severity: "block", message: EMAIL_OFF },
  ]);
}

export type SendResult = {
  replayed: boolean;
  /** Null: no email was asked for. False: the quote is sent, the mail not. */
  emailed: boolean | null;
  /** Shown once; null when none was asked for, or on a repeat. */
  link: { url: string; expiresAt: Date } | null;
};

/** Draft to sent. 422 and 409 with everything that is in the way at once. */
export async function sendQuote(
  call: Sender & {
    idempotencyKey: string;
    email?: QuoteEmail;
    link?: boolean;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<SendResult> {
  const { email, userId } = call;
  if (email) assertEmailOn();
  // Kept out of the posting's result, which is stored with the key.
  const claim: { sent?: QuoteRow; link: Link | null; mailLink: Link | null } = {
    link: null,
    mailLink: null,
  };
  const { replayed } = await onQuote(
    call,
    "quote_send",
    async (state, context) => {
      const { tx } = context;
      assertQuoteAllows("send", state);
      const { quote, lines, today } = state;
      const { acknowledged } = assertPreflight(
        await sendProblems(tx, state),
        call.acknowledgedWarnings,
      );
      if (email) {
        await enforceRateLimits([[QUOTE_EMAILS, quote.workspaceId]]);
      }
      const { quoteValidDays } = await salesSettings(tx, quote.workspaceId);
      const dated = {
        ...quote,
        expiresOn: quote.expiresOn ?? shiftDate(today, quoteValidDays),
      };
      const [saved] = await tx
        .update(salesQuoteTable)
        .set({
          status: "sent",
          expiresOn: dated.expiresOn,
          snapshot: await buildQuoteSnapshot(tx, dated, lines, today),
          sentBy: userId,
          sentAt: new Date(),
          updatedBy: userId,
          updatedAt: new Date(),
        })
        .where(eq(salesQuoteTable.id, quote.id))
        .returning();
      if (!saved) throw new Error("The quote was not saved");
      claim.sent = saved;
      const to = email ? recipientsOf(email) : null;
      await quoteHistory(
        tx,
        quote,
        "sent",
        userId,
        email && to
          ? { to, ...copiesOf(email), expiresOn: saved.expiresOn }
          : { expiresOn: saved.expiresOn },
      );
      await quoteAcknowledged(tx, quote, userId, acknowledged);
      if (email?.includeLink) {
        claim.mailLink = await linkTo(context, saved, today, userId, to);
      }
      if (call.link) {
        claim.link = await linkTo(context, saved, today, userId, null);
      }
      announceQuote(context, quote);
      await publishQuoteEvent(
        context,
        SALES_EVENTS.quoteSent,
        saved,
        userId,
        quote.status,
      );
      return { sent: true };
    },
  );
  if (replayed || !claim.sent) {
    return { replayed: true, emailed: null, link: null };
  }
  let emailed: boolean | null = null;
  if (email) {
    emailed = await deliver(claim.sent, userId, email, claim.mailLink);
    if (!emailed) await noteFailure(call, claim.mailLink);
  }
  return {
    replayed: false,
    emailed,
    link: claim.link && {
      url: claim.link.url,
      expiresAt: claim.link.expiresAt,
    },
  };
}

/** The same quote by email again, to more people or after a failed mail. */
export async function emailQuote(
  call: Sender & { idempotencyKey: string; email: QuoteEmail },
): Promise<{ replayed: boolean }> {
  const { email, userId } = call;
  assertEmailOn();
  const claim: { quote?: QuoteRow; link: Link | null } = { link: null };
  const { replayed } = await onQuote(
    call,
    "quote_email",
    async (state, context) => {
      assertQuoteAllows("share", state);
      // In here, a key sent twice counts once.
      await enforceRateLimits([[QUOTE_EMAILS, state.quote.workspaceId]]);
      claim.quote = state.quote;
      if (email.includeLink) {
        claim.link = await linkTo(
          context,
          state.quote,
          state.today,
          userId,
          recipientsOf(email),
        );
      }
      return { sent: true };
    },
  );
  if (replayed || !claim.quote) return { replayed: true };
  if (!(await deliver(claim.quote, userId, email, claim.link))) {
    await noteFailure(call, claim.link, call.idempotencyKey);
    throw new HTTPException(502, {
      message: `${MAIL_REFUSED}. Nothing was sent`,
    });
  }
  await onQuote(
    { ...call, idempotencyKey: null },
    "quote_emailed",
    async ({ quote }, context) => {
      await quoteHistory(context.tx, quote, "emailed", userId, {
        to: recipientsOf(email),
        ...copiesOf(email),
      });
      announceQuote(context, quote);
    },
  );
  return { replayed: false };
}

async function deliver(
  quote: QuoteRow,
  userId: string,
  email: QuoteEmail,
  link: Link | null,
): Promise<boolean> {
  try {
    const t = pdfTranslator(email.locale);
    const [pdf, { displayName: company }, sender] = await Promise.all([
      renderQuotePdf({
        quote,
        prices: true,
        locale: email.locale,
        paper: email.paper,
      }),
      loadCompanyProfile(db, quote.workspaceId),
      senderOf(userId),
    ]);
    const result = await sendSupplierOrderEmail(
      recipientsOf(email),
      email.subject,
      {
        title: email.subject,
        message: email.message,
        link: link
          ? {
              url: link.url,
              label: t("sales:quotes.email.open"),
              note: t("sales:quotes.email.linkNote"),
            }
          : null,
        footer: t("sales:quotes.email.footer", { company }),
      },
      {
        ...(sender.email ? { replyTo: sender.email } : {}),
        ...copiesOf(email),
        attachments: [
          {
            filename: pdf.fileName,
            content: pdf.bytes,
            contentType: "application/pdf",
          },
        ],
      },
    );
    if (!result.success) throw new Error(result.reason);
    return true;
  } catch (error) {
    console.error(
      "Sales quote: the mail was not sent",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}

/** Nobody got the link, so it goes; with `key`, the same press may retry. */
async function noteFailure(call: Sender, link: Link | null, key?: string) {
  await onQuote(
    { ...call, idempotencyKey: null },
    "quote_email_failed",
    async ({ quote }, context) => {
      const { tx } = context;
      if (key) {
        await tx
          .delete(postingKeyTable)
          .where(
            and(
              eq(postingKeyTable.workspaceId, call.workspaceId),
              eq(postingKeyTable.key, key),
            ),
          );
      }
      if (link) {
        await revokeShareLinks(context, {
          workspaceId: call.workspaceId,
          userId: call.userId,
          recordType: SALES_QUOTE_RECORD_TYPE,
          recordId: quote.id,
          linkId: link.id,
        });
      }
      await quoteHistory(tx, quote, "send_failed", call.userId);
      announceQuote(context, quote);
    },
  );
}

async function senderOf(userId: string) {
  const [user] = await db
    .select({ name: userTable.name, email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return user ?? { name: "", email: "" };
}

/** What the send dialog starts with. No amounts. */
export async function quoteEmailDraft(input: {
  workspaceId: string;
  quoteId: string;
  userId: string;
  locale: string;
}) {
  const quote = await loadQuote(db, input.workspaceId, input.quoteId);
  const [contact] = quote.contactId
    ? await db
        .select({
          name: customerContactTable.name,
          email: customerContactTable.email,
        })
        .from(customerContactTable)
        .where(eq(customerContactTable.id, quote.contactId))
    : [];
  const [{ displayName: company }, sender] = await Promise.all([
    loadCompanyProfile(db, input.workspaceId),
    senderOf(input.userId),
  ]);
  const t = pdfTranslator(input.locale);
  const values = { number: quoteLabel(quote), company };
  return {
    available: isSmtpConfigured(),
    to: contact?.email ? [contact.email] : [],
    subject: t("sales:quotes.email.subject", values),
    message: [
      contact
        ? t("sales:quotes.email.greeting", { name: contact.name })
        : t("sales:quotes.email.greetingNoName"),
      t("sales:quotes.email.body", values),
      [sender.name, company].filter(Boolean).join("\n"),
    ].join("\n\n"),
  };
}
