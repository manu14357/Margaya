import { render } from "@react-email/components";
import { config } from "dotenv-mono";
import type { ReactElement } from "react";
import { assertSupportedSmtpEnv, isSmtpConfigured } from "./smtp-config";
import { getSmtpFrom, getSmtpTransport } from "./smtp-transport";
import EmailChangedEmail, {
  type EmailChangedEmailProps,
} from "./templates/email-changed";
import IntakeReporterEmail, {
  type IntakeReporterEmailProps,
} from "./templates/intake-reporter";
import type { MagicLinkEmailProps } from "./templates/magic-link";
import MagicLinkEmail from "./templates/magic-link";
import NotificationEmail, {
  type NotificationEmailProps,
} from "./templates/notification";
import NotificationBatchEmail, {
  type NotificationBatchEmailProps,
} from "./templates/notification-batch";
import NotificationDigestEmail, {
  type NotificationDigestEmailProps,
} from "./templates/notification-digest";
import type { OtpEmailProps } from "./templates/otp";
import OtpEmail from "./templates/otp";
import PasskeyAddedEmail, {
  type PasskeyAddedEmailProps,
} from "./templates/passkey-added";
import PasswordResetEmail, {
  type PasswordResetEmailProps,
} from "./templates/password-reset";
import SupplierOrderEmail, {
  type SupplierOrderEmailProps,
} from "./templates/supplier-order";
import SupplierPortalInviteEmail, {
  type SupplierPortalInviteEmailProps,
} from "./templates/supplier-portal-invite";
import SupplierQuoteRequestEmail, {
  type SupplierQuoteRequestEmailProps,
} from "./templates/supplier-quote-request";
import TrialReminderEmail, {
  type TrialReminderEmailProps,
} from "./templates/trial-reminder";
import WorkspaceInvitationEmail, {
  type WorkspaceInvitationEmailProps,
} from "./templates/workspace-invitation";

config();

// The transport itself is built lazily from the current settings, but the
// retired SMTP_IGNORE_TLS flag still stops the server at startup.
assertSupportedSmtpEnv();

export const sendMagicLinkEmail = async (
  to: string,
  subject: string,
  data: MagicLinkEmailProps,
) => {
  const emailTemplate = await render(MagicLinkEmail(data));
  try {
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
  } catch (error) {
    console.error("Error sending magic link email", error);
  }
};

export const sendOtpEmail = async (
  to: string,
  subject: string,
  data: OtpEmailProps,
) => {
  const emailTemplate = await render(OtpEmail(data));
  try {
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
  } catch (error) {
    console.error("Error sending OTP email", error);
  }
};

export const sendPasswordResetEmail = async (
  to: string,
  subject: string,
  data: PasswordResetEmailProps,
) => {
  const emailTemplate = await render(PasswordResetEmail(data));
  try {
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
  } catch (error) {
    console.error("Error sending password reset email", error);
  }
};

/** Tells the previous address that the account's email changed. */
export const sendEmailChangedEmail = async (
  to: string,
  subject: string,
  data: EmailChangedEmailProps,
) => {
  if (!isSmtpConfigured()) return;
  const emailTemplate = await render(EmailChangedEmail(data));
  try {
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
  } catch (error) {
    console.error("Error sending email-changed notice", error);
  }
};

/** Tells an account that a passkey was added to it. */
export const sendPasskeyAddedEmail = async (
  to: string,
  subject: string,
  data: PasskeyAddedEmailProps,
) => {
  if (!isSmtpConfigured()) return;
  const emailTemplate = await render(PasskeyAddedEmail(data));
  try {
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
  } catch (error) {
    console.error("Error sending passkey-added notice", error);
  }
};

export type EmailResult = {
  success: boolean;
  reason?: "SMTP_NOT_CONFIGURED";
};

export const sendWorkspaceInvitationEmail = async (
  to: string,
  subject: string,
  data: WorkspaceInvitationEmailProps,
): Promise<EmailResult> => {
  if (!isSmtpConfigured()) {
    return { success: false, reason: "SMTP_NOT_CONFIGURED" };
  }

  try {
    const emailTemplate = await render(
      WorkspaceInvitationEmail({ ...data, to }),
    );
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
    return { success: true };
  } catch (error) {
    console.error("Error sending workspace invitation email", error);
    throw error;
  }
};

export const sendNotificationEmail = async (
  to: string,
  subject: string,
  data: NotificationEmailProps,
): Promise<EmailResult> => {
  if (!isSmtpConfigured()) {
    return { success: false, reason: "SMTP_NOT_CONFIGURED" };
  }

  try {
    const emailTemplate = await render(NotificationEmail(data));
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
    return { success: true };
  } catch (error) {
    console.error("Error sending notification email", error);
    throw error;
  }
};

// Batched and digest emails carry a plain-text part too: they are longer
// lists that text-only clients should still read well.
async function sendHtmlAndText(
  to: string,
  subject: string,
  element: ReactElement,
  options: {
    replyTo?: string;
    cc?: string;
    attachments?: { filename: string; content: Buffer; contentType: string }[];
  } = {},
): Promise<EmailResult> {
  if (!isSmtpConfigured()) {
    return { success: false, reason: "SMTP_NOT_CONFIGURED" };
  }
  const [html, text] = await Promise.all([
    render(element),
    render(element, { plainText: true }),
  ]);
  await getSmtpTransport().sendMail({
    from: getSmtpFrom(),
    to,
    subject,
    html,
    text,
    ...options,
  });
  return { success: true };
}

/** One email listing several notifications, grouped by task. Throws on failure. */
export const sendNotificationBatchEmail = (
  to: string,
  subject: string,
  data: NotificationBatchEmailProps,
): Promise<EmailResult> =>
  sendHtmlAndText(to, subject, NotificationBatchEmail(data));

/** The optional daily or weekly digest. Throws on failure. */
export const sendNotificationDigestEmail = (
  to: string,
  subject: string,
  data: NotificationDigestEmailProps,
): Promise<EmailResult> =>
  sendHtmlAndText(to, subject, NotificationDigestEmail(data));

export const sendTrialReminderEmail = async (
  to: string,
  subject: string,
  data: TrialReminderEmailProps,
) => {
  const emailTemplate = await render(TrialReminderEmail(data));
  try {
    await getSmtpTransport().sendMail({
      from: getSmtpFrom(),
      to,
      subject,
      html: emailTemplate,
    });
  } catch (error) {
    console.error("Error sending trial reminder email", error);
  }
};

/** A request-form reporter's status update. Throws on SMTP failure. */
export const sendIntakeReporterEmail = (
  to: string,
  subject: string,
  data: IntakeReporterEmailProps,
): Promise<EmailResult> =>
  sendHtmlAndText(to, subject, IntakeReporterEmail(data));

/**
 * Asks a supplier for a quote, with their private link. Replies go to the
 * buyer. Throws on SMTP failure.
 */
export const sendSupplierQuoteRequestEmail = (
  to: string,
  subject: string,
  data: SupplierQuoteRequestEmailProps,
  options: {
    replyTo?: string;
    attachments?: { filename: string; content: Buffer; contentType: string }[];
  } = {},
): Promise<EmailResult> =>
  sendHtmlAndText(to, subject, SupplierQuoteRequestEmail(data), options);

/**
 * Invites a supplier contact to the supplier portal, with the link where
 * they choose a password. Replies go to the inviter. Throws on SMTP failure.
 */
export const sendSupplierPortalInviteEmail = (
  to: string,
  subject: string,
  data: SupplierPortalInviteEmailProps,
  options: { replyTo?: string } = {},
): Promise<EmailResult> =>
  sendHtmlAndText(to, subject, SupplierPortalInviteEmail(data), options);

/**
 * Sends a document (an order, quote, invoice, report…) with its PDF attached.
 * Replies go to the sender; `cc` people get a copy and see who else did.
 * Throws on SMTP failure.
 */
export const sendSupplierOrderEmail = (
  to: string,
  subject: string,
  data: SupplierOrderEmailProps,
  options: {
    replyTo?: string;
    cc?: string;
    attachments?: { filename: string; content: Buffer; contentType: string }[];
  } = {},
): Promise<EmailResult> =>
  sendHtmlAndText(to, subject, SupplierOrderEmail(data), options);
