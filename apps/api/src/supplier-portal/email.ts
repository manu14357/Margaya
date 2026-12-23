import {
  isSmtpConfigured,
  sendSupplierPortalInviteEmail,
  supplierPortalInviteSubject,
} from "@margaya/email";
import { eq } from "drizzle-orm";
import db from "../database";
import { userTable } from "../database/schema";
import { limitSupplierEmails } from "../purchasing/platform";
import { publicCompany } from "../share-link/company";

// The invite email. The link is also shown once to the person inviting, so
// a server without email still works: they pass it on themselves.

export async function sendInviteEmail(input: {
  workspaceId: string;
  userId: string;
  to: string;
  contactName: string | null;
  url: string;
  expiresAt: Date;
  locale: string | null;
}): Promise<boolean> {
  if (!isSmtpConfigured()) return false;
  // Nothing here may throw: the invite is saved and its old link is dead, so
  // the person inviting must get the new one, emailed or not. That covers
  // the hourly limit on supplier emails too.
  try {
    await limitSupplierEmails(input.workspaceId);
    const [company, [inviter]] = await Promise.all([
      publicCompany(db, input.workspaceId),
      db
        .select({ email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, input.userId))
        .limit(1),
    ]);
    const result = await sendSupplierPortalInviteEmail(
      input.to,
      supplierPortalInviteSubject(input.locale, { company: company.name }),
      {
        company: company.name,
        contactName: input.contactName,
        email: input.to,
        url: input.url,
        expiresAt: input.expiresAt,
        locale: input.locale,
      },
      inviter?.email ? { replyTo: inviter.email } : {},
    );
    return result.success;
  } catch (error) {
    // The address stays out of the log, and an SMTP message may hold it:
    // only the kind of failure.
    console.error("Supplier portal invite: the email was not sent", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
}
