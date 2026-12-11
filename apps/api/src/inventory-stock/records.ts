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
import {
  inventoryKanbanTable,
  inventoryLocationTable,
  itemTable,
  registerItemTable,
} from "../database/schema";
import { stockItemLabel } from "../inventory/catalog";
import { INVENTORY_APP_KEY, KANBAN_RECORD_TYPE } from "../inventory/types";
import { escapeLike } from "./cursor";
import { exportStock, STOCK_CSV_HEADERS } from "./levels";
import { listStockQuery } from "./schema";
import { BIN_RECORD_TYPE, STOCK_LIST_TYPE } from "./types";

// Stock locations and kanban cards for the shared services: history, search
// and the scan lookup. A bin's code is looked up by the scan resolver itself,
// so it has no findByNumber here. None of them carries a quantity; only the
// Stock tab's list export does, and it needs stock:read.

const selectBins = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: registerItemTable.id,
      code: registerItemTable.code,
      name: registerItemTable.name,
      active: inventoryLocationTable.active,
      createdAt: inventoryLocationTable.createdAt,
    })
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .where(and(eq(inventoryLocationTable.workspaceId, workspaceId), where));

const binSummary = (
  row: Awaited<ReturnType<typeof selectBins>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.code,
  title: row.name,
  status: null,
  path: `inventory/locations/${row.id}`,
  archived: !row.active,
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: BIN_RECORD_TYPE,
  appKey: INVENTORY_APP_KEY,
  icon: "map-pin",
  permissions: {
    read: { stock: ["read"] },
    update: { workspace: ["manage_settings"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectBins(
      workspaceId,
      inArray(inventoryLocationTable.registerItemId, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, binSummary(row)]));
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLike(text)}%`;
    const rows = await selectBins(
      workspaceId,
      or(
        ilike(registerItemTable.code, pattern),
        ilike(registerItemTable.name, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${registerItemTable.code}) = lower(${text})`),
        asc(sql`lower(${registerItemTable.code})`),
      )
      .limit(Math.min(Math.max(limit, 1), 50));
    return rows.map(binSummary);
  },
});

const selectCards = (workspaceId: string, where: SQL | undefined) =>
  db
    .select({
      id: inventoryKanbanTable.id,
      number: inventoryKanbanTable.number,
      active: inventoryKanbanTable.active,
      createdAt: inventoryKanbanTable.createdAt,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      itemName: itemTable.name,
    })
    .from(inventoryKanbanTable)
    .innerJoin(itemTable, eq(itemTable.id, inventoryKanbanTable.itemId))
    .where(and(eq(inventoryKanbanTable.workspaceId, workspaceId), where));

/** A card opens on its tab; there is no page of its own. */
export const kanbanPath = (id: string) =>
  `inventory?tab=kanban&view=${encodeURIComponent(id)}`;

const cardSummary = (
  row: Awaited<ReturnType<typeof selectCards>>[number],
): AppRecordSummary => ({
  id: row.id,
  number: row.number,
  title: `${stockItemLabel({ number: row.itemNumber, revision: row.itemRevision })} ${row.itemName}`,
  status: null,
  path: kanbanPath(row.id),
  archived: !row.active,
  createdAt: row.createdAt,
});

registerAppRecordType({
  type: KANBAN_RECORD_TYPE,
  appKey: INVENTORY_APP_KEY,
  icon: "refresh-cw",
  permissions: {
    read: { stock: ["read"] },
    update: { stock: ["adjust"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectCards(
      workspaceId,
      inArray(inventoryKanbanTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, cardSummary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectCards(
      workspaceId,
      sql`lower(${inventoryKanbanTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
});

const {
  limit: _limit,
  cursor: _cursor,
  ...stockFilterShape
} = listStockQuery.shape;

registerAppRecordType({
  type: STOCK_LIST_TYPE,
  appKey: INVENTORY_APP_KEY,
  permissions: {
    read: { stock: ["read"] },
    update: { stock: ["adjust"] },
  },
  listOnly: true,
  load: async () => new Map(),
  exportList: {
    fileName: "stock",
    columns: STOCK_CSV_HEADERS,
    rows: (workspaceId, query, limit) =>
      exportStock(
        { workspaceId, ...pickListFilters(stockFilterShape, query) },
        limit,
      ),
  },
});
