import { isSmtpConfigured, sendSupplierOrderEmail } from "@margaya/email";
import { and, eq, sql } from "drizzle-orm";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import {
  customerContactTable,
  recordEventTable,
  serviceUnitTable,
} from "../database/schema";
import { userLocale } from "../pdf/service";
import { pdfTranslator } from "../pdf/text";
import { isServiceAppOn } from "../service/platform";
import { loadServiceSettings } from "../service/settings";
import { SERVICE_JOB_RECORD_TYPE, type ServiceEvent } from "../service/types";
import { createShareLink } from "../share-link/service";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { jobHistory, onJob } from "./action";
import { unitText } from "./estimate-pdf";

// One short email to the job's contact when the work starts, waits or is
// done, with a link to the status page. Off unless the settings turn it on.
// Each is sent once in the life of a job, however often it moves: the
// history entry that claims it is written under the job's lock, before the
// mail goes. The mail names no price and never why a job waits.

const CUSTOMER_EMAILS = createRateLimiter({
  name: "service-customer-email",
  windowSeconds: 60 * 60,
  max: 200,
});

const MAILED = ["in_progress", "on_hold", "completed"] as const;
type Mailed = (typeof MAILED)[number];
const isMailed = (status: string): status is Mailed =>
  (MAILED as readonly string[]).includes(status);

const CLAIMED = "customer_emailed";

async function claim(data: ServiceEvent, status: Mailed) {
  return onJob(
    {
      workspaceId: data.workspaceId,
      jobId: data.record.id,
      userId: data.userId,
    },
    "customer_email",
    async (job, context) => {
      // It moved on since: the next change says the newer thing.
      if (job.status !== status || !job.contactId || !data.userId) return null;
      const [contact] = await context.tx
        .select({
          name: customerContactTable.name,
          email: customerContactTable.email,
        })
        .from(customerContactTable)
        .where(eq(customerContactTable.id, job.contactId))
        .limit(1);
      if (!contact?.email) return null;
      const [before] = await context.tx
        .select({ id: recordEventTable.id })
        .from(recordEventTable)
        .where(
          and(
            eq(recordEventTable.workspaceId, job.workspaceId),
            eq(recordEventTable.recordType, SERVICE_JOB_RECORD_TYPE),
            eq(recordEventTable.recordId, job.id),
            eq(recordEventTable.action, CLAIMED),
            sql`${recordEventTable.changes}->>'status' = ${status}`,
          ),
        )
        .limit(1);
      if (before) return null;
      const { url } = await createShareLink(context, {
        workspaceId: job.workspaceId,
        userId: data.userId,
        kind: "service_status",
        recordType: SERVICE_JOB_RECORD_TYPE,
        recordId: job.id,
        recipientName: contact.name,
        recipientEmail: contact.email,
      });
      await jobHistory(context, job, data.userId, CLAIMED, {
        status,
        to: contact.email,
      });
      return { job, url, contact: { ...contact, email: contact.email } };
    },
  );
}

export async function emailCustomer(data: ServiceEvent): Promise<void> {
  const { status } = data.record;
  if (!data.userId || !isMailed(status) || !isSmtpConfigured()) return;
  if (data.changes?.status?.old === "completed") return;
  const settings = await loadServiceSettings(db, data.workspaceId);
  if (!settings.emailCustomers || !(await isServiceAppOn(data.workspaceId))) {
    return;
  }
  await enforceRateLimits([[CUSTOMER_EMAILS, data.workspaceId]]);
  const claimed = await claim(data, status);
  if (!claimed) return;
  const { job, url, contact } = claimed;
  const [{ displayName: company, email: replyTo }, [unit], locale] =
    await Promise.all([
      loadCompanyProfile(db, data.workspaceId),
      job.unitId
        ? db
            .select({
              name: serviceUnitTable.name,
              serialNumber: serviceUnitTable.serialNumber,
            })
            .from(serviceUnitTable)
            .where(eq(serviceUnitTable.id, job.unitId))
        : [],
      userLocale(data.userId),
    ]);
  const t = pdfTranslator(locale);
  const about = [job.number, unit && unitText(unit)]
    .filter(Boolean)
    .join(" · ");
  const subject = t(`service:jobs.customerEmail.${status}.subject`, {
    about,
    company,
  });
  const result = await sendSupplierOrderEmail(
    contact.email,
    subject,
    {
      title: subject,
      message: [
        t("service:jobs.estimate.email.greeting", { name: contact.name }),
        t(`service:jobs.customerEmail.${status}.body`, { about }),
        job.customerMessage,
        company,
      ]
        .filter(Boolean)
        .join("\n\n"),
      link: {
        url,
        label: t("service:jobs.customerEmail.button"),
        note: t("service:jobs.estimate.email.linkNote"),
      },
      footer: t("service:jobs.estimate.email.footer", { company }),
    },
    { ...(replyTo ? { replyTo } : {}) },
  );
  if (!result.success) {
    console.error("Service: the customer email was not sent", result.reason);
  }
}
