import { type AnyColumn, and, eq, type SQL, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import {
  inventoryBalanceTable,
  inventoryCountLineTable,
  inventoryCountTable,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryItemSettingsTable,
  inventoryKanbanTable,
  lotTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  supplierItemTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting/preflight";

// What stock and buying say to a change of an item's unit or tracking. All
// stock figures are kept in the item's unit, so once there are any the unit
// can't change under them. Imported by the item master, so this file
// imports nothing from it.

export type ItemUse = {
  /** Stock changed at least once: movements are never removed. */
  moved: boolean;
  /** A batch or serial number of it exists, also one only planned. */
  numbered: boolean;
  /** A stock document or count under way holds the item. */
  open: boolean;
  /** Any stock document, also one whose item was not kept in stock. */
  documented: boolean;
  /** An order not closed or cancelled converts to the item's unit. */
  ordered: boolean;
  /** Minimums, kanban cards or supplier parts are typed in the unit. */
  planned: boolean;
};

// One type for every part of a union, whether the column may be null or not.
const itemIdOf = (column: AnyColumn) => sql<string | null>`${column}`.as("id");
const exists = (query: SQL) => sql<boolean>`exists (${query})`;

/** Reads only; each question is one index lookup on the item. */
export async function itemUse(
  executor: Executor,
  itemId: string,
): Promise<ItemUse> {
  const { rows } = await executor.execute<ItemUse>(sql`
    select
      ${exists(sql`select 1 from ${inventoryBalanceTable} where item_id = ${itemId}`)} as moved,
      ${exists(sql`select 1 from ${lotTable} where item_id = ${itemId}`)} as numbered,
      ${exists(sql`
        select 1 from ${inventoryDocumentLineTable} l
        join ${inventoryDocumentTable} d on d.id = l.document_id
        where l.item_id = ${itemId} and d.status in ('draft', 'in_approval', 'in_transit')
      `)} or ${exists(sql`
        select 1 from ${inventoryCountLineTable} l
        join ${inventoryCountTable} c on c.id = l.count_id
        where l.item_id = ${itemId} and c.status not in ('posted', 'cancelled')
      `)} as open,
      ${exists(sql`select 1 from ${inventoryDocumentLineTable} where item_id = ${itemId}`)} as documented,
      ${exists(sql`
        select 1 from ${purchaseOrderLineTable} l
        join ${purchaseOrderTable} o on o.id = l.order_id
        where l.item_id = ${itemId} and o.status not in ('closed', 'cancelled')
      `)} as ordered,
      ${exists(sql`
        select 1 from ${inventoryItemSettingsTable} where item_id = ${itemId}
          and (min_quantity is not null or max_quantity is not null or reorder_quantity is not null)
      `)} or ${exists(sql`select 1 from ${inventoryKanbanTable} where item_id = ${itemId}`)}
        or ${exists(sql`select 1 from ${supplierItemTable} where item_id = ${itemId}`)} as planned
  `);
  const row = rows[0];
  if (!row) throw new Error("itemUse: no answer");
  return row;
}

type ItemRef = { id: string; number: string; revision: string };

/** Pure, for the unit tests. */
export function stockChangeProblems(
  item: ItemRef,
  change: { unit: boolean; tracking: boolean },
  use: ItemUse,
): PostingProblem[] {
  const label = item.revision
    ? `${item.number} rev ${item.revision}`
    : item.number;
  const problem = (
    code: string,
    severity: PostingProblem["severity"],
    message: string,
  ): PostingProblem => ({
    code,
    severity,
    message,
    values: { number: item.number, revision: item.revision },
    target: { type: "item", id: item.id },
  });
  const what =
    change.unit && change.tracking
      ? "unit and tracking"
      : change.unit
        ? "unit"
        : "tracking";
  if (use.moved || (change.unit && use.documented)) {
    return [
      problem(
        "item_has_movements",
        "block",
        `${label} has stock movements, so its ${what} can't change. Create a new item instead.`,
      ),
    ];
  }
  if (use.numbered) {
    return [
      problem(
        "item_has_lots",
        "block",
        `${label} has batches or serial numbers, so its ${what} can't change. Create a new item instead.`,
      ),
    ];
  }
  if (use.open) {
    return [
      problem(
        "item_in_open_stock_work",
        "block",
        `${label} is on a stock document or count that is still open. Finish or delete it before changing the ${what}.`,
      ),
    ];
  }
  if (!change.unit) return [];
  if (use.ordered) {
    return [
      problem(
        "item_on_open_orders",
        "block",
        `${label} is on purchase orders that convert to its unit. Close them or remove the lines before changing the unit.`,
      ),
    ];
  }
  if (use.planned) {
    return [
      problem(
        "item_planned_in_unit",
        "warn",
        `Minimums, kanban cards or supplier parts of ${label} are typed in its unit. Their numbers stay and will count in the new unit.`,
      ),
    ];
  }
  return [];
}

/** The problems of one edit; reads only when the unit or tracking changes. */
export async function itemStockProblems(
  executor: Executor,
  item: ItemRef & { unitId: string; tracking: string },
  values: { unitId?: string; tracking?: string },
): Promise<PostingProblem[]> {
  const change = {
    unit: values.unitId !== undefined && values.unitId !== item.unitId,
    tracking:
      values.tracking !== undefined && values.tracking !== item.tracking,
  };
  if (!change.unit && !change.tracking) return [];
  return stockChangeProblems(item, change, await itemUse(executor, item.id));
}

/**
 * Every item an import must not give another unit or tracking, so the row
 * check can name the row without a query of its own.
 */
export async function itemsInStockUse(
  executor: Executor,
  workspaceId: string,
): Promise<{ moved: Set<string>; unitUsed: Set<string> }> {
  const [moved, unitUsed] = await Promise.all([
    union(
      executor
        .selectDistinct({ id: itemIdOf(inventoryBalanceTable.itemId) })
        .from(inventoryBalanceTable)
        .where(eq(inventoryBalanceTable.workspaceId, workspaceId)),
      executor
        .selectDistinct({ id: itemIdOf(lotTable.itemId) })
        .from(lotTable)
        .where(eq(lotTable.workspaceId, workspaceId)),
      executor
        .selectDistinct({ id: itemIdOf(inventoryDocumentLineTable.itemId) })
        .from(inventoryDocumentLineTable)
        .innerJoin(
          inventoryDocumentTable,
          eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
        )
        .where(
          and(
            eq(inventoryDocumentLineTable.workspaceId, workspaceId),
            sql`${inventoryDocumentTable.status} in ('draft', 'in_approval', 'in_transit')`,
          ),
        ),
      executor
        .selectDistinct({ id: itemIdOf(inventoryCountLineTable.itemId) })
        .from(inventoryCountLineTable)
        .innerJoin(
          inventoryCountTable,
          eq(inventoryCountTable.id, inventoryCountLineTable.countId),
        )
        .where(
          and(
            eq(inventoryCountLineTable.workspaceId, workspaceId),
            sql`${inventoryCountTable.status} not in ('posted', 'cancelled')`,
          ),
        ),
    ),
    union(
      executor
        .selectDistinct({ id: itemIdOf(inventoryDocumentLineTable.itemId) })
        .from(inventoryDocumentLineTable)
        .where(eq(inventoryDocumentLineTable.workspaceId, workspaceId)),
      executor
        .selectDistinct({ id: itemIdOf(purchaseOrderLineTable.itemId) })
        .from(purchaseOrderLineTable)
        .innerJoin(
          purchaseOrderTable,
          eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
        )
        .where(
          and(
            eq(purchaseOrderLineTable.workspaceId, workspaceId),
            sql`${purchaseOrderTable.status} not in ('closed', 'cancelled')`,
          ),
        ),
      executor
        .selectDistinct({ id: itemIdOf(inventoryItemSettingsTable.itemId) })
        .from(inventoryItemSettingsTable)
        .where(
          and(
            eq(inventoryItemSettingsTable.workspaceId, workspaceId),
            sql`(${inventoryItemSettingsTable.minQuantity} is not null or ${inventoryItemSettingsTable.maxQuantity} is not null or ${inventoryItemSettingsTable.reorderQuantity} is not null)`,
          ),
        ),
      executor
        .selectDistinct({ id: itemIdOf(inventoryKanbanTable.itemId) })
        .from(inventoryKanbanTable)
        .where(eq(inventoryKanbanTable.workspaceId, workspaceId)),
      executor
        .selectDistinct({ id: itemIdOf(supplierItemTable.itemId) })
        .from(supplierItemTable)
        .where(eq(supplierItemTable.workspaceId, workspaceId)),
    ),
  ]);
  const ids = (rows: { id: string | null }[]) =>
    new Set(rows.flatMap((row) => (row.id ? [row.id] : [])));
  return { moved: ids(moved), unitUsed: ids(unitUsed) };
}
