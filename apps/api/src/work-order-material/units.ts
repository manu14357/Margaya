import { compareDecimal, decimalPlaces } from "@margaya/apps";
import { and, asc, eq, inArray, max } from "drizzle-orm";
import { workOrderUnitTable } from "../database/schema";
import {
  type Executor,
  loadStockItems,
  type StockItem,
} from "../inventory/catalog";
import { isLotsAppOn } from "../lot/platform";
import { createLots, type LotQuantity } from "../lot/service";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { plannedPieces } from "../work-order/quantities";
import type { WorkOrderRow } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import { unitsToReceive } from "./allocation";
import { isTracked } from "./common";
import { orderMovements } from "./stock";

// The serial units or the batch a tracked item's order makes. They exist
// from release, so a label can go on the part before any stock of it does.

/** More serial units than this belong on several orders. */
export const MAX_SERIAL_UNITS = 1_000;

export function loadUnits(executor: Executor, orderId: string) {
  return executor
    .select()
    .from(workOrderUnitTable)
    .where(eq(workOrderUnitTable.workOrderId, orderId))
    .orderBy(asc(workOrderUnitTable.position), asc(workOrderUnitTable.id));
}

async function trackedItem(
  executor: Executor,
  order: WorkOrderRow,
): Promise<StockItem | null> {
  const item = (
    await loadStockItems(executor, order.workspaceId, [order.itemId])
  ).get(order.itemId);
  return item && isTracked(item) && (await isLotsAppOn(order.workspaceId))
    ? item
    : null;
}

/** Why the units of this order can't be made. */
export async function unitProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  const item = await trackedItem(executor, order);
  if (item?.tracking !== "serial") return [];
  const pieces = plannedPieces(order);
  if (decimalPlaces(pieces) > 0) {
    return [
      {
        code: "serial_whole_units",
        severity: "block",
        message: "An item with serial numbers is made in whole pieces.",
      },
    ];
  }
  if (compareDecimal(pieces, String(MAX_SERIAL_UNITS)) > 0) {
    return [
      {
        code: "too_many_serials",
        severity: "block",
        message: `An order makes at most ${MAX_SERIAL_UNITS} pieces with serial numbers. Split it into several orders.`,
        values: { max: MAX_SERIAL_UNITS },
      },
    ];
  }
  return [];
}

async function addUnits(
  context: PostingContext,
  order: WorkOrderRow,
  count: number,
  userId: string | null,
): Promise<string[]> {
  if (count <= 0) return [];
  const { tx } = context;
  const lots = await createLots(context, {
    workspaceId: order.workspaceId,
    userId,
    itemId: order.itemId,
    lots: Array.from({ length: count }, () => ({})),
    madeOn: await workspaceToday(order.workspaceId, tx),
    workOrderId: order.id,
  });
  const [last] = await tx
    .select({ position: max(workOrderUnitTable.position) })
    .from(workOrderUnitTable)
    .where(eq(workOrderUnitTable.workOrderId, order.id));
  const start = (last?.position ?? -1) + 1;
  await tx.insert(workOrderUnitTable).values(
    lots.map((lot, index) => ({
      workspaceId: order.workspaceId,
      workOrderId: order.id,
      lotId: lot.id,
      position: start + index,
    })),
  );
  return lots.map((lot) => lot.id);
}

/**
 * Makes the units a tracked item's order still lacks: one serial per piece
 * to start, or one batch for all of them. Never takes one away.
 */
export async function ensureUnits(
  context: PostingContext,
  order: WorkOrderRow,
  userId: string | null = null,
  options: { starting?: boolean } = {},
): Promise<void> {
  const item = await trackedItem(context.tx, order);
  if (!item) return;
  // Serial numbers can wait for the first work, or for the receipt
  // (outputLots makes them there).
  if (item.tracking === "serial") {
    const { serialTiming } = await loadProductionSettings(
      context.tx,
      order.workspaceId,
    );
    if (serialTiming === "finish") return;
    if (serialTiming === "start" && !options.starting && !order.startedAt) {
      return;
    }
  }
  const units = (await loadUnits(context.tx, order.id)).filter(
    (unit) => unit.status !== "scrapped",
  );
  const wanted =
    item.tracking === "serial"
      ? Math.min(Math.ceil(Number(plannedPieces(order))), MAX_SERIAL_UNITS)
      : 1;
  await addUnits(context, order, wanted - units.length, userId);
}

/**
 * Serials given at the receipt, for an order that posts no stock:
 * without the Inventory app no lot line makes them.
 */
export async function ensureReceivedUnits(
  context: PostingContext,
  order: WorkOrderRow,
  received: string,
  userId: string,
): Promise<void> {
  const item = await trackedItem(context.tx, order);
  if (item?.tracking !== "serial") return;
  const { serialTiming } = await loadProductionSettings(
    context.tx,
    order.workspaceId,
  );
  if (serialTiming !== "finish") return;
  const units = (await loadUnits(context.tx, order.id)).filter(
    (unit) => unit.status !== "scrapped",
  );
  await addUnits(
    context,
    order,
    Math.ceil(Number(received)) - units.length,
    userId,
  );
}

/** The lots a receipt of `quantity` takes when nobody named them. */
export async function outputLots(
  context: PostingContext,
  order: WorkOrderRow,
  item: StockItem,
  quantity: string,
  userId: string,
): Promise<LotQuantity[]> {
  const { tx } = context;
  const units = await loadUnits(tx, order.id);
  if (item.tracking === "batch") {
    const open = units.filter((unit) => unit.status !== "scrapped");
    const lotId =
      open.at(-1)?.lotId ?? (await addUnits(context, order, 1, userId))[0];
    return lotId ? [{ lotId, quantity }] : [];
  }
  const received = new Set(
    (
      await orderMovements(tx, {
        workspaceId: order.workspaceId,
        orderId: order.id,
        kind: "receipt",
      })
    ).flatMap((row) => row.lotId ?? []),
  );
  const count = Math.ceil(Number(quantity));
  const lotIds = unitsToReceive(
    units.map((unit) => ({ ...unit, received: received.has(unit.lotId) })),
    count,
  );
  lotIds.push(
    ...(await addUnits(context, order, count - lotIds.length, userId)),
  );
  return lotIds.map((lotId) => ({ lotId, quantity: "1" }));
}

/** Marks received lots as finished units, also ones named by hand. */
export async function completeUnits(
  context: PostingContext,
  order: WorkOrderRow,
  lotIds: readonly string[],
): Promise<void> {
  if (lotIds.length === 0) return;
  const { tx } = context;
  const known = await tx
    .update(workOrderUnitTable)
    .set({ status: "completed", updatedAt: new Date() })
    .where(
      and(
        eq(workOrderUnitTable.workOrderId, order.id),
        inArray(workOrderUnitTable.lotId, [...lotIds]),
      ),
    )
    .returning({ lotId: workOrderUnitTable.lotId });
  const seen = new Set(known.map((unit) => unit.lotId));
  const missing = [...new Set(lotIds)].filter((id) => !seen.has(id));
  if (missing.length === 0) return;
  const [last] = await tx
    .select({ position: max(workOrderUnitTable.position) })
    .from(workOrderUnitTable)
    .where(eq(workOrderUnitTable.workOrderId, order.id));
  const start = (last?.position ?? -1) + 1;
  await tx
    .insert(workOrderUnitTable)
    .values(
      missing.map((lotId, index) => ({
        workspaceId: order.workspaceId,
        workOrderId: order.id,
        lotId,
        status: "completed" as const,
        position: start + index,
      })),
    )
    // A batch another order started belongs to that order.
    .onConflictDoNothing();
}
