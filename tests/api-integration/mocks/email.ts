import type { EmailResult } from "../../../packages/email/src/send-email";

export { OTP_EXPIRY_SECONDS } from "../../../packages/email/src/otp-expiry";
export {
  emailCopy,
  fill,
  notificationCopy,
  plural,
} from "../../../packages/email/src/templates/copy";
export {
  type EmailLocale,
  emailLocales,
  resolveEmailLocale,
} from "../../../packages/email/src/templates/resolve-locale";

export async function sendMagicLinkEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<void> {
  return undefined;
}

export async function sendOtpEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<void> {
  return undefined;
}

export async function sendEmailChangedEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<void> {
  return undefined;
}

export async function sendPasskeyAddedEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<void> {
  return undefined;
}

export async function sendPasswordResetEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<void> {
  return undefined;
}

export async function sendWorkspaceInvitationEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<EmailResult> {
  return { success: true };
}

export async function sendNotificationEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<EmailResult> {
  return { success: true };
}

export async function sendNotificationBatchEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<EmailResult> {
  return { success: true };
}

export async function sendNotificationDigestEmail(
  _to: string,
  _subject: string,
  _data: unknown,
): Promise<EmailResult> {
  return { success: true };
}

let smtpConfigured = false;

/** Tests that check outgoing mail turn SMTP "on"; it is off by default. */
export function setSmtpConfiguredForTests(configured: boolean): void {
  smtpConfigured = configured;
}

export function isSmtpConfigured(): boolean {
  return smtpConfigured;
}

export { intakeReporterSubject } from "../../../packages/email/src/templates/intake-reporter-copy";

/** Every reporter status email "sent" in this run, oldest first. */
export const sentIntakeReporterEmails: Array<{
  to: string;
  subject: string;
  data: Record<string, unknown>;
}> = [];

export async function sendIntakeReporterEmail(
  to: string,
  subject: string,
  data: Record<string, unknown>,
): Promise<EmailResult> {
  if (!smtpConfigured) return { success: false, reason: "SMTP_NOT_CONFIGURED" };
  sentIntakeReporterEmails.push({ to, subject, data });
  return { success: true };
}

export { supplierPortalInviteSubject } from "../../../packages/email/src/templates/supplier-portal-invite";
export { supplierQuoteRequestSubject } from "../../../packages/email/src/templates/supplier-quote-request";

/** Every supplier portal invite "sent" in this run, oldest first. */
export const sentSupplierPortalInviteEmails: Array<{
  to: string;
  subject: string;
  data: Record<string, unknown>;
}> = [];

export async function sendSupplierPortalInviteEmail(
  to: string,
  subject: string,
  data: Record<string, unknown>,
): Promise<EmailResult> {
  if (!smtpConfigured) return { success: false, reason: "SMTP_NOT_CONFIGURED" };
  sentSupplierPortalInviteEmails.push({ to, subject, data });
  return { success: true };
}

/** Every quote request "sent" to a supplier in this run, oldest first. */
export const sentSupplierQuoteRequestEmails: Array<{
  to: string;
  subject: string;
  data: Record<string, unknown>;
  attachments: { filename: string; content: Buffer }[];
}> = [];

export async function sendSupplierQuoteRequestEmail(
  to: string,
  subject: string,
  data: Record<string, unknown>,
  options: { attachments?: { filename: string; content: Buffer }[] } = {},
): Promise<EmailResult> {
  if (!smtpConfigured) return { success: false, reason: "SMTP_NOT_CONFIGURED" };
  sentSupplierQuoteRequestEmails.push({
    to,
    subject,
    data,
    attachments: options.attachments ?? [],
  });
  return { success: true };
}

export { classifySmtpError } from "../../../packages/email/src/classify-smtp-error";

export function setSmtpConfigProvider(_provider: unknown): void {}

type TestEmailResult = Awaited<
  ReturnType<
    typeof import("../../../packages/email/src/test-email").sendTestEmail
  >
>;

let nextTestEmailResult: TestEmailResult = {
  sent: true,
  code: "ok",
  message: "The test email was sent.",
};

/** Tests choose what the next `sendTestEmail` call answers. */
export function setTestEmailResult(result: TestEmailResult): void {
  nextTestEmailResult = result;
}

export async function sendTestEmail(
  _to: string,
  _options: { instanceName: string; locale?: string | null },
): Promise<TestEmailResult> {
  return nextTestEmailResult;
}

/** The health page's SMTP check: no server in these tests. */
export async function verifySmtpConnection(_options?: {
  timeoutMs?: number;
}): Promise<{ ok: boolean; code: string; latencyMs: number | null } | null> {
  return null;
}

/** Purchase order mails of a test, newest last. */
export const sentSupplierOrderEmails: Array<{
  to: string;
  subject: string;
  data: unknown;
  attachments: { filename: string; content: Buffer }[];
  /** Only when the mail had copies. */
  cc?: string;
}> = [];
let supplierOrderEmailFails = false;

/** Makes the mail server refuse purchase order mails. */
export function setSupplierOrderEmailFails(fails: boolean): void {
  supplierOrderEmailFails = fails;
}

export async function sendSupplierOrderEmail(
  to: string,
  subject: string,
  data: unknown,
  options: {
    cc?: string;
    attachments?: { filename: string; content: Buffer }[];
  } = {},
): Promise<EmailResult> {
  if (supplierOrderEmailFails) throw new Error("550 mailbox unavailable");
  sentSupplierOrderEmails.push({
    to,
    subject,
    data,
    attachments: options.attachments ?? [],
    ...(options.cc ? { cc: options.cc } : {}),
  });
  return { success: true };
}
