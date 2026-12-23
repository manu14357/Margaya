import { and, count, desc, eq, notInArray, sql } from "drizzle-orm";
import db from "../database";
import {
  projectTable,
  salesInvoiceTable,
  salesOpportunityTable,
  salesOrderTable,
  salesQuoteTable,
  serviceJobTable,
  serviceReturnTable,
  serviceUnitTable,
  taskTable,
} from "../database/schema";
import { loadCustomer } from "./service";

// Everything that names one customer, for its page: one short list per kind,
// newest first, with a count. No prices. The caller passes the kinds it may
// read; work on a hidden project's task is left out, count included.

export const CUSTOMER_DOCUMENT_KINDS = [
  "sales_opportunity",
  "sales_quote",
  "sales_order",
  "sales_invoice",
  "service_job",
  "service_unit",
  "service_return",
] as const;
export type CustomerDocumentKind = (typeof CUSTOMER_DOCUMENT_KINDS)[number];

const PER_KIND = 50;

type Entry = {
  id: string;
  number: string | null;
  title: string | null;
  status: string;
  date: Date;
  /** For an opportunity, which is a task. */
  projectId?: string;
};
type Group = { total: number; entries: Entry[] };
type Reader = (
  customerId: string,
  hiddenProjectIds: readonly string[],
) => Promise<Group>;

const visibleTask = (hiddenProjectIds: readonly string[]) =>
  and(
    sql`${taskTable.deletedAt} is null and ${projectTable.deletedAt} is null`,
    hiddenProjectIds.length > 0
      ? notInArray(taskTable.projectId, [...hiddenProjectIds])
      : undefined,
  );

const READERS: Record<CustomerDocumentKind, Reader> = {
  sales_opportunity: async (customerId, hidden) => {
    const where = and(
      eq(salesOpportunityTable.customerId, customerId),
      visibleTask(hidden),
    );
    const [entries, [total]] = await Promise.all([
      db
        .select({
          id: salesOpportunityTable.taskId,
          number: sql<null>`null`,
          title: taskTable.title,
          status: salesOpportunityTable.outcome,
          projectId: taskTable.projectId,
          date: salesOpportunityTable.createdAt,
        })
        .from(salesOpportunityTable)
        .innerJoin(taskTable, eq(taskTable.id, salesOpportunityTable.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(where)
        .orderBy(desc(salesOpportunityTable.createdAt))
        .limit(PER_KIND),
      db
        .select({ value: count() })
        .from(salesOpportunityTable)
        .innerJoin(taskTable, eq(taskTable.id, salesOpportunityTable.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(where),
    ]);
    return { entries, total: total?.value ?? 0 };
  },
  sales_quote: async (customerId) => {
    const where = eq(salesQuoteTable.customerId, customerId);
    const [entries, [total]] = await Promise.all([
      db
        .select({
          id: salesQuoteTable.id,
          number: sql<string>`${salesQuoteTable.number} || case when ${salesQuoteTable.revision} > 0 then ' r' || ${salesQuoteTable.revision} else '' end`,
          title: salesQuoteTable.reference,
          status: salesQuoteTable.status,
          date: salesQuoteTable.createdAt,
        })
        .from(salesQuoteTable)
        .where(where)
        .orderBy(desc(salesQuoteTable.createdAt))
        .limit(PER_KIND),
      db.select({ value: count() }).from(salesQuoteTable).where(where),
    ]);
    return { entries, total: total?.value ?? 0 };
  },
  sales_order: async (customerId) => {
    const where = eq(salesOrderTable.customerId, customerId);
    const [entries, [total]] = await Promise.all([
      db
        .select({
          id: salesOrderTable.id,
          number: salesOrderTable.number,
          title: salesOrderTable.customerPo,
          status: salesOrderTable.status,
          date: salesOrderTable.createdAt,
        })
        .from(salesOrderTable)
        .where(where)
        .orderBy(desc(salesOrderTable.createdAt))
        .limit(PER_KIND),
      db.select({ value: count() }).from(salesOrderTable).where(where),
    ]);
    return { entries, total: total?.value ?? 0 };
  },
  sales_invoice: async (customerId) => {
    const where = eq(salesInvoiceTable.customerId, customerId);
    const [entries, [total]] = await Promise.all([
      db
        .select({
          id: salesInvoiceTable.id,
          number: salesInvoiceTable.number,
          title: salesInvoiceTable.customerPo,
          status: salesInvoiceTable.status,
          date: salesInvoiceTable.createdAt,
        })
        .from(salesInvoiceTable)
        .where(where)
        .orderBy(desc(salesInvoiceTable.createdAt))
        .limit(PER_KIND),
      db.select({ value: count() }).from(salesInvoiceTable).where(where),
    ]);
    return { entries, total: total?.value ?? 0 };
  },
  service_job: async (customerId, hidden) => {
    const where = and(
      eq(serviceJobTable.customerId, customerId),
      visibleTask(hidden),
    );
    const [entries, [total]] = await Promise.all([
      db
        .select({
          id: serviceJobTable.id,
          number: serviceJobTable.number,
          title: taskTable.title,
          status: serviceJobTable.status,
          date: serviceJobTable.createdAt,
        })
        .from(serviceJobTable)
        .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(where)
        .orderBy(desc(serviceJobTable.createdAt))
        .limit(PER_KIND),
      db
        .select({ value: count() })
        .from(serviceJobTable)
        .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(where),
    ]);
    return { entries, total: total?.value ?? 0 };
  },
  service_unit: async (customerId) => {
    const where = eq(serviceUnitTable.customerId, customerId);
    const [entries, [total]] = await Promise.all([
      db
        .select({
          id: serviceUnitTable.id,
          number: serviceUnitTable.serialNumber,
          title: serviceUnitTable.name,
          status: serviceUnitTable.status,
          date: serviceUnitTable.createdAt,
        })
        .from(serviceUnitTable)
        .where(where)
        .orderBy(desc(serviceUnitTable.createdAt))
        .limit(PER_KIND),
      db.select({ value: count() }).from(serviceUnitTable).where(where),
    ]);
    return { entries, total: total?.value ?? 0 };
  },
  service_return: async (customerId) => {
    const where = eq(serviceReturnTable.customerId, customerId);
    const [entries, [total]] = await Promise.all([
      db
        .select({
          id: serviceReturnTable.id,
          number: serviceReturnTable.number,
          title: serviceReturnTable.reference,
          status: serviceReturnTable.status,
          date: serviceReturnTable.createdAt,
        })
        .from(serviceReturnTable)
        .where(where)
        .orderBy(desc(serviceReturnTable.createdAt))
        .limit(PER_KIND),
      db.select({ value: count() }).from(serviceReturnTable).where(where),
    ]);
    return { entries, total: total?.value ?? 0 };
  },
};

export async function customerDocuments(input: {
  workspaceId: string;
  customerId: string;
  kinds: readonly CustomerDocumentKind[];
  hiddenProjectIds: readonly string[];
}) {
  await loadCustomer(db, input.workspaceId, input.customerId);
  return {
    groups: await Promise.all(
      input.kinds.map(async (kind) => ({
        kind,
        ...(await READERS[kind](input.customerId, input.hiddenProjectIds)),
      })),
    ),
  };
}
