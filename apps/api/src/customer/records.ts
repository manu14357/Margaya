import { and, eq, ilike, inArray, sql } from "drizzle-orm";
import { numberedRecordQueries } from "../app-record/numbered-queries";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { customerTable, priceListTable } from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { CUSTOMER_CSV_COLUMNS, exportCustomerRows } from "./csv";
import { CUSTOMER_RECORD_TYPE, PRICE_LIST_RECORD_TYPE } from "./types";

// Customers and price lists in the shared services: task links, history,
// search, favourites, scan lookup, files and the CSV export. They belong to
// the workspace, not to a project, and their summaries hold no prices.

const queries = numberedRecordQueries({
  table: customerTable,
  columns: {
    id: customerTable.id,
    workspaceId: customerTable.workspaceId,
    number: customerTable.number,
    title: customerTable.name,
    status: customerTable.status,
    createdAt: customerTable.createdAt,
  },
  path: (id) => id,
  archived: (row) => row.status === "inactive",
});

/** A customer opens in Sales, or in Service where Sales is off. */
async function inItsModule<T extends AppRecordSummary>(
  workspaceId: string,
  summaries: readonly T[],
): Promise<T[]> {
  if (summaries.length === 0) return [];
  const module = (await isWorkspaceAppEnabled(workspaceId, "sales"))
    ? "sales"
    : "service";
  return summaries.map((row) => ({
    ...row,
    path: `${module}/customers/${row.id}`,
  }));
}

registerAppRecordType({
  type: CUSTOMER_RECORD_TYPE,
  appKey: "sales",
  otherAppKeys: ["service"],
  icon: "building-2",
  permissions: {
    read: { customer: ["read"] },
    update: { customer: ["update"] },
  },
  load: async (workspaceId, ids) =>
    new Map(
      (
        await inItsModule(workspaceId, [
          ...(await queries.load(workspaceId, ids)).values(),
        ])
      ).map((row) => [row.id, row]),
    ),
  findByNumber: queries.findByNumber,
  search: async (workspaceId, text, limit) =>
    inItsModule(workspaceId, await queries.search(workspaceId, text, limit)),
  exportList: {
    columns: CUSTOMER_CSV_COLUMNS,
    fileName: "customers",
    rows: (workspaceId, query, limit) =>
      exportCustomerRows(workspaceId, query, limit),
  },
});

const toPriceList = (
  row: Pick<
    typeof priceListTable.$inferSelect,
    "id" | "name" | "active" | "createdAt"
  >,
): AppRecordSummary => ({
  id: row.id,
  number: null,
  title: row.name,
  status: null,
  path: `sales/price-lists/${row.id}`,
  archived: !row.active,
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: PRICE_LIST_RECORD_TYPE,
  appKey: "sales",
  icon: "tags",
  permissions: {
    read: { customer: ["read"], sales_price: ["read"] },
    // Price lists are sales data (P5-2): their fields, tags, files and
    // comments are written with sales_price:update, like the list itself.
    update: { sales_price: ["read", "update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select()
      .from(priceListTable)
      .where(
        and(
          eq(priceListTable.workspaceId, workspaceId),
          inArray(priceListTable.id, [...ids]),
        ),
      );
    return new Map(rows.map((row) => [row.id, toPriceList(row)]));
  },
  search: async (workspaceId, text, limit) =>
    (
      await db
        .select()
        .from(priceListTable)
        .where(
          and(
            eq(priceListTable.workspaceId, workspaceId),
            ilike(priceListTable.name, `%${escapeLikePattern(text)}%`),
          ),
        )
        .orderBy(sql`lower(${priceListTable.name})`)
        .limit(Math.min(Math.max(limit, 1), 50))
    ).map(toPriceList),
});
