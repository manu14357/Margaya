import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import { pickListFilters } from "../app-record/export-filters";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import { registerApprovalRecordType } from "../approval-policy/service";
import db from "../database";
import { inventoryCountTable } from "../database/schema";
import {
  COUNT_APPROVAL_TYPE,
  INVENTORY_APP_KEY,
  STOCK_COUNT_RECORD_TYPE,
} from "../inventory/types";
import { escapeLikePattern } from "../search/like-pattern";
import { listCounts } from "./queries";
import { listCountsQuery } from "./schema";

// Stock counts for the shared services: history, task links, search, the
// scan lookup, the list export and approval policies. Nothing here carries a
// quantity or how many lines differ, so a blind count stays blind.

const columns = {
  id: inventoryCountTable.id,
  number: inventoryCountTable.number,
  name: inventoryCountTable.name,
  status: inventoryCountTable.status,
  createdAt: inventoryCountTable.createdAt,
};

function selectCounts(workspaceId: string, where: SQL | undefined) {
  return db
    .select(columns)
    .from(inventoryCountTable)
    .where(and(eq(inventoryCountTable.workspaceId, workspaceId), where));
}

function summary(
  row: Awaited<ReturnType<typeof selectCounts>>[number],
): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    // The name is optional; the number always reads as a title.
    title: row.name ?? row.number,
    status: row.status,
    path: `inventory/counts/${row.id}`,
    archived: row.status === "posted" || row.status === "cancelled",
    createdAt: row.createdAt,
  };
}

const {
  limit: _limit,
  cursor: _cursor,
  ...countFilterShape
} = listCountsQuery.shape;

registerAppRecordType({
  type: STOCK_COUNT_RECORD_TYPE,
  appKey: INVENTORY_APP_KEY,
  icon: "clipboard-list",
  permissions: {
    read: { stock: ["read"] },
    update: { stock: ["count"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectCounts(
      workspaceId,
      inArray(inventoryCountTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectCounts(
      workspaceId,
      sql`lower(${inventoryCountTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectCounts(
      workspaceId,
      or(
        ilike(inventoryCountTable.number, pattern),
        ilike(inventoryCountTable.name, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${inventoryCountTable.number}) = lower(${text})`),
        desc(inventoryCountTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(summary);
  },
  exportList: {
    fileName: "stock-counts",
    columns: [
      "number",
      "name",
      "status",
      "site_code",
      "site",
      "blind",
      "places",
      "counted",
      "started_at",
      "posted_at",
      "created_by",
      "created_at",
    ],
    rows: async (workspaceId, query, limit) => {
      const { counts } = await listCounts(
        workspaceId,
        { read: true, move: false, count: false, adjust: false },
        { ...pickListFilters(countFilterShape, query), limit },
      );
      return counts.map((count) => [
        count.number,
        count.name,
        count.status,
        count.site.code,
        count.site.name,
        count.blind,
        count.progress.lines,
        count.progress.counted,
        count.snapshotAt,
        count.postedAt,
        count.createdBy?.name ?? null,
        count.createdAt,
      ]);
    },
  },
});

registerApprovalRecordType({
  type: COUNT_APPROVAL_TYPE,
  appKey: INVENTORY_APP_KEY,
  hasAmount: false,
});
