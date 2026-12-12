import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  customerTable,
  type SalesInvoiceStatus,
  salesInvoiceTable,
  serviceJobTable,
  taskTable,
} from "../database/schema";
import { isSalesAppOn } from "../sales/platform";
import { SALES_APP_KEY, SALES_INVOICE_RECORD_TYPE } from "../sales/types";
import { escapeLikePattern } from "../search/like-pattern";
import { SERVICE_APP_KEY } from "../service/types";

// Invoices for the shared record services: history, links, files, search and
// scan. The title is the customer's name; never an amount. The CSV export and
// the PDF have routes of their own, because they carry prices.

const SEARCH_MAX = 50;

function selectInvoices(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: salesInvoiceTable.id,
      number: salesInvoiceTable.number,
      title: customerTable.name,
      status: salesInvoiceTable.status,
      createdAt: salesInvoiceTable.createdAt,
      // The project of the job it bills; who can't see that can't see this.
      projectId: taskTable.projectId,
    })
    .from(salesInvoiceTable)
    .innerJoin(
      customerTable,
      eq(customerTable.id, salesInvoiceTable.customerId),
    )
    .leftJoin(
      serviceJobTable,
      eq(serviceJobTable.id, salesInvoiceTable.serviceJobId),
    )
    .leftJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
    .where(and(eq(salesInvoiceTable.workspaceId, workspaceId), where));
}

async function summaries(
  workspaceId: string,
  rows: {
    id: string;
    number: string;
    title: string;
    status: SalesInvoiceStatus;
    createdAt: Date;
    projectId: string | null;
  }[],
): Promise<AppRecordSummary[]> {
  if (rows.length === 0) return [];
  // Service makes invoices too, and has their page while Sales is off.
  const app = (await isSalesAppOn(workspaceId)) ? "sales" : "service";
  return rows.map((row) => ({
    ...row,
    path: `${app}/invoices/${row.id}`,
    archived: row.status === "paid" || row.status === "voided",
  }));
}

registerAppRecordType({
  type: SALES_INVOICE_RECORD_TYPE,
  appKey: SALES_APP_KEY,
  otherAppKeys: [SERVICE_APP_KEY],
  permissions: {
    read: { sales_invoice: ["read"] },
    update: { sales_invoice: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await summaries(
      workspaceId,
      await selectInvoices(
        workspaceId,
        inArray(salesInvoiceTable.id, [...ids]),
      ),
    );
    return new Map(rows.map((row) => [row.id, row]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectInvoices(
      workspaceId,
      sql`lower(${salesInvoiceTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectInvoices(
      workspaceId,
      or(
        ilike(salesInvoiceTable.number, pattern),
        ilike(salesInvoiceTable.customerPo, pattern),
        ilike(customerTable.name, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${salesInvoiceTable.number}) = lower(${text})`),
        desc(salesInvoiceTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return summaries(workspaceId, rows);
  },
});
