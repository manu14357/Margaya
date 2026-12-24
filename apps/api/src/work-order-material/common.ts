import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  type WorkOrderStatus,
  workOrderMaterialTable,
  workOrderPartScrapTable,
  workOrderTable,
} from "../database/schema";
import type { Executor, StockItem } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { publishProductionChange, recordEvent } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import type { PostingContext, Transaction } from "../utils/posting";
import type { WorkOrderRow } from "../work-order/service";

export type MaterialRow = typeof workOrderMaterialTable.$inferSelect;

export const MATERIAL_NOT_FOUND = "Material not found on this order";

/** Batch or serial: its stock names lots. */
export const isTracked = (item: Pick<StockItem, "tracking"> | undefined) =>
  item?.tracking === "batch" || item?.tracking === "serial";

/** Material moves on an order that is released and not settled yet. */
const MOVES_IN: readonly WorkOrderStatus[] = [
  "released",
  "in_progress",
  "paused",
  "completed",
];

export function assertMovable(order: Pick<WorkOrderRow, "status" | "number">) {
  if (MOVES_IN.includes(order.status)) return;
  throw new HTTPException(409, {
    message:
      order.status === "draft"
        ? `${order.number} is a draft. Release it first.`
        : `${order.number} is ${order.status}; nothing moves on it any more.`,
  });
}

export function loadMaterials(
  executor: Executor,
  orderId: string,
): Promise<MaterialRow[]> {
  return executor
    .select()
    .from(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.workOrderId, orderId))
    .orderBy(
      asc(workOrderMaterialTable.position),
      asc(workOrderMaterialTable.id),
    );
}

/** The named materials of the order, locked in id order; 404 for others. */
export async function lockMaterials(
  tx: Transaction,
  orderId: string,
  materialIds: readonly string[],
): Promise<Map<string, MaterialRow>> {
  const ids = [...new Set(materialIds)];
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select()
    .from(workOrderMaterialTable)
    .where(
      and(
        eq(workOrderMaterialTable.workOrderId, orderId),
        inArray(workOrderMaterialTable.id, ids),
      ),
    )
    .orderBy(asc(workOrderMaterialTable.id))
    .for("update");
  if (rows.length !== ids.length) {
    throw new HTTPException(404, { message: MATERIAL_NOT_FOUND });
  }
  return new Map(rows.map((row) => [row.id, row]));
}

/** Parts spoiled at an operation, per material; ones taken back don't count. */
export async function spoiledParts(
  executor: Executor,
  orderId: string,
): Promise<Map<string, string>> {
  const rows = await executor
    .select({
      materialId: workOrderPartScrapTable.materialId,
      quantity: sql<string>`sum(${workOrderPartScrapTable.quantity})::text`,
    })
    .from(workOrderPartScrapTable)
    .where(eq(workOrderPartScrapTable.workOrderId, orderId))
    .groupBy(workOrderPartScrapTable.materialId);
  return new Map(rows.map((row) => [row.materialId, row.quantity]));
}

/** The order's counters now: the caller's row may be older than its writes. */
export async function currentQuantities(tx: Transaction, orderId: string) {
  const [row] = await tx
    .select({
      completed: workOrderTable.completedQuantity,
      received: workOrderTable.receivedQuantity,
    })
    .from(workOrderTable)
    .where(eq(workOrderTable.id, orderId))
    .limit(1);
  return {
    completed: row?.completed ?? "0",
    received: row?.received ?? "0",
  };
}

/** Whether stock is written: the Inventory app is on. */
export const writesStock = (order: Pick<WorkOrderRow, "workspaceId">) =>
  isInventoryAppOn(order.workspaceId);

/**
 * The order's site. With Inventory on, stock has to be somewhere; without
 * it, the document is only a record.
 */
export function siteOf(order: WorkOrderRow, postStock: boolean): string | null {
  if (order.siteId || !postStock) return order.siteId;
  throw new HTTPException(422, {
    message: `Choose the site of ${order.number} first.`,
  });
}

export function orderHistory(
  tx: Transaction,
  order: Pick<WorkOrderRow, "id" | "workspaceId">,
  action: string,
  userId: string | null,
  changes: Record<string, unknown>,
) {
  return recordEvent(tx, {
    workspaceId: order.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: order.id,
    action,
    actorId: userId,
    changes,
  });
}

export function announceOrder(
  context: PostingContext,
  order: Pick<WorkOrderRow, "id" | "workspaceId" | "projectId">,
) {
  context.afterCommit(() =>
    publishProductionChange({
      workspaceId: order.workspaceId,
      recordType: WORK_ORDER_RECORD_TYPE,
      recordId: order.id,
      projectId: order.projectId,
    }),
  );
}
