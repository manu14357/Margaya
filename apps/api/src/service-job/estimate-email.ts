import { isSmtpConfigured, sendSupplierOrderEmail } from "@margaya/email";
import { eq } from "drizzle-orm";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import { customerContactTable, userTable } from "../database/schema";
import type { PdfPaper } from "../pdf/spec";
import { pdfTranslator } from "../pdf/text";
import { emailAddresses } from "../utils/document-email";
import { assertPreflight } from "../utils/posting";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import type { JobCall } from "./action";
import { sendEstimate } from "./estimate";
import { renderEstimatePdf } from "./estimate-pdf";
import { loadServiceJob } from "./service";

// Sending an estimate: the link is always made and shown once; with
// addresses it also goes out by email, with the PDF. A mail the server
// doesn't take leaves the estimate sent, and the answer says so: the link is
// there to pass on by hand.

const ESTIMATE_EMAILS = createRateLimiter({
  name: "service-estimate-email",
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

async function contactOf(contactId: string | null) {
  if (!contactId) return null;
  const [contact] = await db
    .select({
      name: customerContactTable.name,
      email: customerContactTable.email,
    })
    .from(customerContactTable)
    .where(eq(customerContactTable.id, contactId))
    .limit(1);
  return contact ?? null;
}

/** What the send dialog starts with. No amounts. */
export async function estimateEmailDraft(
  input: Pick<JobCall, "workspaceId" | "userId" | "jobId"> & {
    locale: string;
  },
) {
  const job = await loadServiceJob(db, input.workspaceId, input.jobId);
  const [contact, { displayName: company }, sender] = await Promise.all([
    contactOf(job.contactId),
    loadCompanyProfile(db, input.workspaceId),
    senderOf(input.userId),
  ]);
  const t = pdfTranslator(input.locale);
  const values = { number: job.number, company };
  return {
    available: isSmtpConfigured(),
    to: contact?.email ? [contact.email] : [],
    subject: t("service:jobs.estimate.email.subject", values),
    message: [
      contact
        ? t("service:jobs.estimate.email.greeting", { name: contact.name })
        : t("service:jobs.estimate.email.greetingNoName"),
      t("service:jobs.estimate.email.body", values),
      [sender.name, company].filter(Boolean).join("\n"),
    ].join("\n\n"),
  };
}

export async function sendEstimateByEmail(
  call: Omit<JobCall, "idempotencyKey"> & {
    /** Empty: only make the link. */
    to: readonly string[];
    /** Copies, sent only with an address in `to`. */
    cc?: readonly string[];
    subject?: string;
    message?: string;
    expiresInDays?: number;
    locale: string;
    paper?: PdfPaper;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ url: string; expiresAt: Date; emailed: boolean }> {
  const { to, cc } = emailAddresses(call.to, call.cc);
  if (to) {
    if (!isSmtpConfigured()) {
      assertPreflight([
        {
          code: "email_off",
          severity: "block",
          message: "Email isn't set up on this server",
        },
      ]);
    }
    await enforceRateLimits([[ESTIMATE_EMAILS, call.workspaceId]]);
  }
  const before = await loadServiceJob(db, call.workspaceId, call.jobId);
  const contact = await contactOf(before.contactId);
  const { url, expiresAt } = await sendEstimate({
    ...call,
    recipient: { name: contact?.name, email: to || contact?.email },
  });
  if (!to) return { url, expiresAt, emailed: false };
  try {
    const [job, draft, sender, { displayName: company }] = await Promise.all([
      loadServiceJob(db, call.workspaceId, call.jobId),
      estimateEmailDraft(call),
      senderOf(call.userId),
      loadCompanyProfile(db, call.workspaceId),
    ]);
    const pdf = await renderEstimatePdf({
      job,
      locale: call.locale,
      paper: call.paper,
    });
    const t = pdfTranslator(call.locale);
    const subject = call.subject?.trim() || draft.subject;
    const result = await sendSupplierOrderEmail(
      to,
      subject,
      {
        title: subject,
        message: call.message?.trim() || draft.message,
        link: {
          url,
          label: t("service:jobs.estimate.email.button"),
          note: t("service:jobs.estimate.email.linkNote"),
        },
        footer: t("service:jobs.estimate.email.footer", { company }),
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
    return { url, expiresAt, emailed: true };
  } catch (error) {
    console.error(
      "Service: the estimate email was not sent",
      error instanceof Error ? error.message : error,
    );
    return { url, expiresAt, emailed: false };
  }
}
