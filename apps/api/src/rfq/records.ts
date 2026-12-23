import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { numberedRecordQueries } from "../app-record/numbered-queries";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  rfqTable,
  supplierQuoteTable,
  supplierTable,
} from "../database/schema";
import {
  PURCHASING_APP_KEY,
  RFQ_RECORD_TYPE,
  SUPPLIER_QUOTE_RECORD_TYPE,
} from "../purchasing/types";
import { escapeLikePattern } from "../search/like-pattern";

// Requests and supplier quotes for the shared services: history, files, task
// links, search and scan. A quote reads as its supplier's name. No prices.

const permissions = { read: { rfq: ["read"] }, update: { rfq: ["update"] } };

registerAppRecordType({
  type: RFQ_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  permissions,
  ...numberedRecordQueries({
    table: rfqTable,
    columns: {
      id: rfqTable.id,
      workspaceId: rfqTable.workspaceId,
      number: rfqTable.number,
      title: rfqTable.title,
      status: rfqTable.status,
      createdAt: rfqTable.createdAt,
    },
    path: (id) => `purchasing/rfqs/${id}`,
    archived: (row) => row.status === "closed" || row.status === "cancelled",
  }),
});

const DONE = new Set(["ordered", "declined", "cancelled"]);

function selectQuotes(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: supplierQuoteTable.id,
      number: supplierQuoteTable.number,
      supplier: supplierTable.name,
      status: supplierQuoteTable.status,
      createdAt: supplierQuoteTable.createdAt,
    })
    .from(supplierQuoteTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierQuoteTable.supplierId),
    )
    .where(and(eq(supplierQuoteTable.workspaceId, workspaceId), where));
}

const summary = (
  row: Awaited<ReturnType<typeof selectQuotes>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: row.supplier,
  status: row.status,
  path: `purchasing/quotes/${row.id}`,
  archived: DONE.has(row.status),
  createdAt: row.createdAt,
});

const numberIs = (code: string) =>
  sql`lower(${supplierQuoteTable.number}) = lower(${code})`;

registerAppRecordType({
  type: SUPPLIER_QUOTE_RECORD_TYPE,
  appKey: PURCHASING_APP_KEY,
  permissions,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectQuotes(
      workspaceId,
      inArray(supplierQuoteTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) =>
    (await selectQuotes(workspaceId, numberIs(code)).limit(5)).map(
      (row) => row.id,
    ),
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectQuotes(
      workspaceId,
      or(
        ilike(supplierQuoteTable.number, pattern),
        ilike(supplierQuoteTable.supplierReference, pattern),
        ilike(supplierTable.name, pattern),
      ),
    )
      .orderBy(desc(numberIs(text)), desc(supplierQuoteTable.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
});
