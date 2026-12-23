import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  customerTable,
  type SalesOrderStatus,
  salesOrderTable,
} from "../database/schema";
import { SALES_APP_KEY, SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { escapeLikePattern } from "../search/like-pattern";

// Sales orders for the shared record services: task links, history, files,
// search, favourites and scan. The title is the customer's name. The PDFs
// have routes of their own, because the confirmation carries prices only some
// readers may see.

const SEARCH_MAX = 50;

type SummaryRow = {
  id: string;
  number: string;
  title: string;
  status: SalesOrderStatus;
  createdAt: Date;
};

function selectOrders(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: salesOrderTable.id,
      number: salesOrderTable.number,
      title: customerTable.name,
      status: salesOrderTable.status,
      createdAt: salesOrderTable.createdAt,
    })
    .from(salesOrderTable)
    .innerJoin(customerTable, eq(customerTable.id, salesOrderTable.customerId))
    .where(and(eq(salesOrderTable.workspaceId, workspaceId), where));
}

const summary = (row: SummaryRow): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: row.title,
  status: row.status,
  path: `sales/orders/${row.id}`,
  archived: row.status === "closed" || row.status === "cancelled",
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: SALES_ORDER_RECORD_TYPE,
  appKey: SALES_APP_KEY,
  permissions: {
    read: { sales_order: ["read"] },
    update: { sales_order: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectOrders(
      workspaceId,
      inArray(salesOrderTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectOrders(
      workspaceId,
      sql`lower(${salesOrderTable.number}) = lower(${code})`,
    ).limit(1);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectOrders(
      workspaceId,
      or(
        ilike(salesOrderTable.number, pattern),
        ilike(salesOrderTable.customerPo, pattern),
        ilike(customerTable.name, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${salesOrderTable.number}) = lower(${text})`),
        desc(salesOrderTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
});
