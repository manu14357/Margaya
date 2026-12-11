import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { pickListFilters } from "../app-record/export-filters";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import { inventoryDocumentTable } from "../database/schema";
import {
  INVENTORY_APP_KEY,
  STOCK_DOCUMENT_RECORD_TYPE,
} from "../inventory/types";
import { escapeLikePattern } from "../search/like-pattern";
import { listDocuments } from "./queries";
import { listDocumentsQuery } from "./schema";
import { MAX_LIST_LIMIT } from "./types";

// Stock documents for the shared services: history, files, task links,
// search, the scan lookup and the list export. A document belongs to no
// project: stock:read alone decides who sees it.

const selectDocuments = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      partnerName: inventoryDocumentTable.partnerName,
      reference: inventoryDocumentTable.reference,
      status: inventoryDocumentTable.status,
      createdAt: inventoryDocumentTable.createdAt,
    })
    .from(inventoryDocumentTable)
    .where(and(eq(inventoryDocumentTable.workspaceId, workspaceId), where))
    .$dynamic();

const summary = (
  row: Awaited<ReturnType<typeof selectDocuments>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title:
    [row.partnerName, row.reference].filter(Boolean).join(" · ") || row.number,
  status: row.status,
  path: `inventory/documents/${row.id}`,
  archived: row.status === "posted" || row.status === "voided",
  createdAt: row.createdAt,
});

const {
  limit: _limit,
  cursor: _cursor,
  ...filterShape
} = listDocumentsQuery.shape;

registerAppRecordType({
  type: STOCK_DOCUMENT_RECORD_TYPE,
  appKey: INVENTORY_APP_KEY,
  icon: "file-text",
  permissions: {
    read: { stock: ["read"] },
    update: { stock: ["move"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectDocuments(
      workspaceId,
      inArray(inventoryDocumentTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectDocuments(
      workspaceId,
      sql`lower(${inventoryDocumentTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectDocuments(
      workspaceId,
      or(
        ilike(inventoryDocumentTable.number, pattern),
        ilike(inventoryDocumentTable.partnerName, pattern),
        ilike(inventoryDocumentTable.reference, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${inventoryDocumentTable.number}) = lower(${text})`),
        desc(inventoryDocumentTable.createdAt),
        asc(inventoryDocumentTable.id),
      )
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
  exportList: {
    fileName: "stock-documents",
    columns: [
      "number",
      "kind",
      "status",
      "site_code",
      "to_site_code",
      "partner",
      "reference",
      "source",
      "purpose",
      "lines",
      "posting_date",
      "created_by",
      "created_at",
    ],
    rows: async (workspaceId, query, limit) => {
      const filters = pickListFilters(filterShape, query);
      const rows: (string | number | Date | null)[][] = [];
      let cursor: string | undefined;
      do {
        const page = await listDocuments(workspaceId, {
          ...filters,
          cursor,
          limit: Math.min(MAX_LIST_LIMIT, limit - rows.length),
        });
        for (const document of page.documents) {
          rows.push([
            document.number,
            document.kind,
            document.status,
            document.site?.code ?? null,
            document.toSite?.code ?? null,
            document.partnerName,
            document.reference,
            document.source?.number ?? null,
            document.purpose,
            document.lines,
            document.postingDate,
            document.createdBy?.name ?? null,
            document.createdAt,
          ]);
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor && rows.length < limit);
      return rows;
    },
  },
});
