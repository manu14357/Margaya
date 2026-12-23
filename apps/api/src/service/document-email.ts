import { and, eq } from "drizzle-orm";
import type { RecordPdfEmail } from "../app-record/registry";
import db from "../database";
import {
  customerContactTable,
  serviceJobTable,
  serviceReturnTable,
} from "../database/schema";

// The service documents a customer gets by email from the record's page:
// the service report and the return slip. Neither prints a price.

async function contactOf(contactId: string | null | undefined) {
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

export const reportEmail: RecordPdfEmail = {
  copy: "service:jobs.report.email",
  recipient: async (workspaceId, jobId) => {
    const [job] = await db
      .select({
        number: serviceJobTable.number,
        contactId: serviceJobTable.contactId,
      })
      .from(serviceJobTable)
      .where(
        and(
          eq(serviceJobTable.workspaceId, workspaceId),
          eq(serviceJobTable.id, jobId),
        ),
      )
      .limit(1);
    return {
      number: job?.number ?? "",
      contact: await contactOf(job?.contactId),
    };
  },
};

export const returnSlipEmail: RecordPdfEmail = {
  copy: "service:returns.slipEmail",
  recipient: async (workspaceId, returnId) => {
    const [found] = await db
      .select({
        number: serviceReturnTable.number,
        contactId: serviceReturnTable.contactId,
      })
      .from(serviceReturnTable)
      .where(
        and(
          eq(serviceReturnTable.workspaceId, workspaceId),
          eq(serviceReturnTable.id, returnId),
        ),
      )
      .limit(1);
    return {
      number: found?.number ?? "",
      contact: await contactOf(found?.contactId),
    };
  },
};
