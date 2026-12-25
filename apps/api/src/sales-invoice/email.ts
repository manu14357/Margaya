import { isSmtpConfigured, sendSupplierOrderEmail } from "@margaya/email";
import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import { customerContactTable, userTable } from "../database/schema";
import type { PdfPaper } from "../pdf/spec";
import { pdfTranslator } from "../pdf/text";
import { SALES_EVENTS } from "../sales/types";
import { emailAddresses } from "../utils/document-email";
import { assertPreflight, type PostingProblem } from "../utils/posting";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { type InvoiceCall, onInvoice, saveInvoice } from "./action";
import { announceInvoice, invoiceHistory, loadInvoice } from "./core";
import { fixAndSend, forgetPostingKey, publishInvoiceEvent } from "./lifecycle";
import { renderInvoicePdf } from "./pdf";

// Sending an invoice by email, with its PDF. The first mail sends the draft;
// later ones are copies and change nothing but when and to whom.
//
// A mail can't be taken back, so it is claimed before it goes: one
// transaction takes the dialog's key and marks the invoice, and only its
// winner sends. When sending fails the claim is undone, so the draft is a
// draft again and trying again works.

const AGAIN_WITHIN_MS = 2 * 60 * 1000;
const INVOICE_EMAILS = createRateLimiter({
  name: "invoice-email",
  windowSeconds: 60 * 60,
  max: 200,
});

async function senderOf(userId: string) {
  const [user] = await db
    .select({ name: userTable.name, email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return user ?? { name: "", email: "" };
}

/** What the send dialog starts with. No amounts. */
export async function emailDraft(input: InvoiceCall & { locale: string }) {
  const invoice = await loadInvoice(db, input.workspaceId, input.invoiceId);
  const [contact] = invoice.contactId
    ? await db
        .select({
          name: customerContactTable.name,
          email: customerContactTable.email,
        })
        .from(customerContactTable)
        .where(eq(customerContactTable.id, invoice.contactId))
    : [];
  const [{ displayName: company }, sender] = await Promise.all([
    loadCompanyProfile(db, input.workspaceId),
    senderOf(input.userId),
  ]);
  const t = pdfTranslator(input.locale);
  const values = {
    number: invoice.number,
    company,
    date: new Intl.DateTimeFormat(input.locale, {
      dateStyle: "long",
      timeZone: "UTC",
    }).format(new Date(`${invoice.dueDate}T00:00:00Z`)),
  };
  // A credit note gives money back, so no day to pay by.
  const credit = invoice.kind === "credit_note";
  return {
    available: isSmtpConfigured(),
    to: contact?.email ? [contact.email] : [],
    subject: credit
      ? t("sales:invoices.email.creditSubject", values)
      : t("sales:invoices.email.subject", values),
    message: [
      contact
        ? t("sales:invoices.email.greeting", { name: contact.name })
        : t("sales:invoices.email.greetingNoName"),
      credit
        ? t("sales:invoices.email.creditBody", values)
        : t("sales:invoices.email.body", values),
      [sender.name, company].filter(Boolean).join("\n"),
    ].join("\n\n"),
    emailedAt: invoice.emailedAt,
    emailedTo: invoice.emailedTo,
  };
}

/** The same people again, moments after the last time. */
function againProblem(
  invoice: { emailedAt: Date | null; emailedTo: string | null },
  to: string,
  now: Date,
): PostingProblem[] {
  return invoice.emailedAt &&
    invoice.emailedTo === to &&
    now.getTime() - invoice.emailedAt.getTime() < AGAIN_WITHIN_MS
    ? [
        {
          code: "recently_sent",
          severity: "warn",
          message: `This invoice was sent to ${to} a moment ago.`,
          values: { to },
        },
      ]
    : [];
}

type SendEmail = InvoiceCall & {
  /** One per dialog: the same key never sends twice. */
  idempotencyKey: string;
  to: readonly string[];
  cc?: readonly string[];
  subject: string;
  message: string;
  locale: string;
  paper?: PdfPaper;
  acknowledgedWarnings?: readonly string[];
};

export async function sendInvoiceEmail(
  call: SendEmail,
): Promise<{ sent: true; replayed: boolean }> {
  if (!isSmtpConfigured()) {
    assertPreflight([
      {
        code: "email_off",
        severity: "block",
        message: "Email isn't set up on this server",
      },
    ]);
  }
  const { to, cc } = emailAddresses(call.to, call.cc);
  const claimedAt = new Date();
  let before: {
    draft: boolean;
    emailedAt: Date | null;
    emailedTo: string | null;
  } = { draft: false, emailedAt: null, emailedTo: null };
  const { replayed } = await onInvoice(
    call,
    "email",
    "invoice_email",
    async (locked, context) => {
      const { invoice } = locked;
      // In here, a key sent twice counts once.
      await enforceRateLimits([[INVOICE_EMAILS, call.workspaceId]]);
      before = {
        draft: invoice.status === "draft",
        emailedAt: invoice.emailedAt,
        emailedTo: invoice.emailedTo,
      };
      const claim = { emailedAt: claimedAt, emailedTo: to };
      const problems = againProblem(invoice, to, claimedAt);
      if (before.draft) {
        await fixAndSend(context, locked, { ...call, problems, set: claim });
      } else {
        assertPreflight(problems, call.acknowledgedWarnings);
        await saveInvoice(context, invoice, claim);
      }
      return { sent: true };
    },
  );
  if (replayed) return { sent: true, replayed };

  try {
    await deliver(call, { to, cc });
  } catch (error) {
    console.error(
      "Invoice: the mail was not sent",
      error instanceof Error ? error.message : error,
    );
    await undoClaim(call, claimedAt, before);
    throw new HTTPException(502, {
      message: "The mail server didn't take the email. Nothing was sent",
    });
  }
  await onInvoice(
    { ...call, idempotencyKey: null },
    null,
    "invoice_emailed",
    async ({ invoice }, context) => {
      await invoiceHistory(context.tx, invoice, "sent", call.userId, {
        to,
        ...(cc ? { cc } : {}),
      });
      if (before.draft) {
        await publishInvoiceEvent(
          context,
          SALES_EVENTS.invoiceSent,
          { status: "draft" },
          invoice,
          call.userId,
        );
      }
      announceInvoice(context, invoice);
    },
  );
  return { sent: true, replayed: false };
}

async function deliver(
  call: SendEmail,
  { to, cc }: { to: string; cc: string | null },
) {
  const t = pdfTranslator(call.locale);
  const [pdf, { displayName: company }, sender] = await Promise.all([
    renderInvoicePdf({ ...call, prices: true }),
    loadCompanyProfile(db, call.workspaceId),
    senderOf(call.userId),
  ]);
  // A plain letter with a file; the same one suppliers get.
  const result = await sendSupplierOrderEmail(
    to,
    call.subject,
    {
      title: call.subject,
      message: call.message,
      link: null,
      footer: t("sales:invoices.email.footer", { company }),
    },
    {
      ...(sender.email ? { replyTo: sender.email } : {}),
      ...(cc ? { cc } : {}),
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
}

async function undoClaim(
  call: SendEmail,
  claimedAt: Date,
  before: {
    draft: boolean;
    emailedAt: Date | null;
    emailedTo: string | null;
  },
) {
  await onInvoice(
    { ...call, idempotencyKey: null },
    null,
    "invoice_email_failed",
    async ({ invoice }, context) => {
      await forgetPostingKey(context, call.workspaceId, call.idempotencyKey);
      // Somebody else may have sent or paid it since; theirs stays.
      if (invoice.emailedAt?.getTime() === claimedAt.getTime()) {
        await saveInvoice(context, invoice, {
          emailedAt: before.emailedAt,
          emailedTo: before.emailedTo,
          ...(before.draft && invoice.status === "sent"
            ? {
                status: "draft" as const,
                sentBy: null,
                sentAt: null,
                snapshot: null,
                billTo: null,
              }
            : {}),
        });
      }
      await invoiceHistory(context.tx, invoice, "send_failed", call.userId);
      announceInvoice(context, invoice);
    },
  );
}
