import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  customerTable,
  type SalesQuoteStatus,
  salesQuoteTable,
} from "../database/schema";
import { SALES_APP_KEY, SALES_QUOTE_RECORD_TYPE } from "../sales/types";
import { escapeLikePattern } from "../search/like-pattern";
import { quoteLabel } from "./core";

// Quotes for the shared record services: task links, history, files,
// search, favourites and scan. The title is the customer's name. The PDF has
// a route of its own, because it carries prices only some readers may see.

const SEARCH_MAX = 50;

function selectQuotes(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: salesQuoteTable.id,
      number: salesQuoteTable.number,
      revision: salesQuoteTable.revision,
      title: customerTable.name,
      status: salesQuoteTable.status,
      createdAt: salesQuoteTable.createdAt,
    })
    .from(salesQuoteTable)
    .innerJoin(customerTable, eq(customerTable.id, salesQuoteTable.customerId))
    .where(and(eq(salesQuoteTable.workspaceId, workspaceId), where));
}

const OVER = new Set<SalesQuoteStatus>([
  "lost",
  "expired",
  "cancelled",
  "replaced",
]);

function summary(row: {
  id: string;
  number: string;
  revision: number;
  title: string;
  status: SalesQuoteStatus;
  createdAt: Date;
}): AppRecordSummary {
  return {
    id: row.id,
    number: quoteLabel(row),
    title: row.title,
    status: row.status,
    path: `sales/quotes/${row.id}`,
    archived: OVER.has(row.status),
    createdAt: row.createdAt,
  };
}

registerAppRecordType({
  type: SALES_QUOTE_RECORD_TYPE,
  appKey: SALES_APP_KEY,
  permissions: {
    read: { sales_quote: ["read"] },
    update: { sales_quote: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectQuotes(
      workspaceId,
      inArray(salesQuoteTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  // Every revision has the number; the newest is the one people mean.
  findByNumber: async (workspaceId, code) => {
    const rows = await selectQuotes(
      workspaceId,
      sql`lower(${salesQuoteTable.number}) = lower(${code})`,
    )
      .orderBy(desc(salesQuoteTable.revision))
      .limit(1);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectQuotes(
      workspaceId,
      and(
        ne(salesQuoteTable.status, "replaced"),
        or(
          ilike(salesQuoteTable.number, pattern),
          ilike(salesQuoteTable.reference, pattern),
          ilike(customerTable.name, pattern),
        ),
      ),
    )
      .orderBy(
        desc(sql`lower(${salesQuoteTable.number}) = lower(${text})`),
        desc(salesQuoteTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
});
