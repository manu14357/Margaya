export {
  classifySmtpError,
  SMTP_TEST_MESSAGES,
  type SmtpTestCode,
  type SmtpTestResult,
} from "./classify-smtp-error";
export { OTP_EXPIRY_SECONDS } from "./otp-expiry";
export {
  type EmailResult,
  sendEmailChangedEmail,
  sendIntakeReporterEmail,
  sendMagicLinkEmail,
  sendNotificationBatchEmail,
  sendNotificationDigestEmail,
  sendNotificationEmail,
  sendOtpEmail,
  sendPasskeyAddedEmail,
  sendPasswordResetEmail,
  sendSupplierOrderEmail,
  sendSupplierPortalInviteEmail,
  sendSupplierQuoteRequestEmail,
  sendTrialReminderEmail,
  sendWorkspaceInvitationEmail,
} from "./send-email";
export {
  isSmtpConfigured,
  type SmtpConfig,
  type SmtpConfigProvider,
  type SmtpSecurity,
  setSmtpConfigProvider,
} from "./smtp-config";
export { emailCopy, fill, notificationCopy, plural } from "./templates/copy";
export type { IntakeReporterEmailProps } from "./templates/intake-reporter";
export {
  type IntakeReporterState,
  intakeReporterSubject,
} from "./templates/intake-reporter-copy";
export type {
  EmailMessages,
  NotificationTexts,
} from "./templates/messages.generated";
export type {
  NotificationBatchChange,
  NotificationBatchEmailProps,
  NotificationBatchGroup,
} from "./templates/notification-batch";
export type {
  DigestBrief,
  DigestLateOrder,
  DigestMention,
  DigestProjectUpdate,
  DigestTask,
  DigestWorkspace,
  NotificationDigestEmailProps,
} from "./templates/notification-digest";
export {
  type EmailLocale,
  emailLocales,
  resolveEmailLocale,
} from "./templates/resolve-locale";
export type { SupplierOrderEmailProps } from "./templates/supplier-order";
export {
  type SupplierPortalInviteEmailProps,
  supplierPortalInviteSubject,
} from "./templates/supplier-portal-invite";
export {
  type SupplierQuoteRequestEmailProps,
  supplierQuoteRequestSubject,
} from "./templates/supplier-quote-request";
export {
  type SmtpVerifyResult,
  sendTestEmail,
  verifySmtpConnection,
} from "./test-email";
