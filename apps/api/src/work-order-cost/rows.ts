import { addDecimal } from "@margaya/apps";
import { createId } from "@paralleldrive/cuid2";
import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  taskTable,
  type WorkOrderCostSource,
  workOrderCostTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { publishProductionChange } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import {
  lockOrder,
  type PostingContext,
  type Transaction,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import type { WorkOrderRow } from "../work-order/service";
import { AMOUNT_SCALE, isZero, negate } from "./amounts";
import { orderCurrency } from "./rates";

// How rows of the order's cost ledger are written: only ever added. Used by
// ledger.ts alone, which is the writer the rest of the API calls.

export type CostRow = typeof workOrderCostTable.$inferSelect;
export type NewCost = Omit<
  typeof workOrderCostTable.$inferInsert,
  "id" | "workspaceId" | "workOrderId" | "currency" | "createdAt"
>;
/** What posting needs to know of an order. */
export type CostOrder = Pick<WorkOrderRow, "id" | "workspaceId" | "status">;

export async function insertCosts(
  tx: Transaction,
  order: CostOrder,
  currency: string,
  rows: readonly NewCost[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(workOrderCostTable).values(
    rows.map((row) => ({
      ...row,
      id: createId(),
      workspaceId: order.workspaceId,
      workOrderId: order.id,
      currency,
    })),
  );
}

const reversal = alias(workOrderCostTable, "reversal");

/** A row that stands: not a reversal, and not reversed. */
export function isStanding(executor: Executor) {
  return and(
    isNull(workOrderCostTable.reversesId),
    notExists(
      executor
        .select({ id: reversal.id })
        .from(reversal)
        .where(eq(reversal.reversesId, workOrderCostTable.id)),
    ),
  );
}

export async function standingRows(
  tx: Transaction,
  sourceType: WorkOrderCostSource,
  sourceIds: readonly string[],
): Promise<CostRow[]> {
  if (sourceIds.length === 0) return [];
  return tx
    .select()
    .from(workOrderCostTable)
    .where(
      and(
        eq(workOrderCostTable.sourceType, sourceType),
        inArray(workOrderCostTable.sourceId, [...new Set(sourceIds)]),
        isStanding(tx),
      ),
    )
    .orderBy(workOrderCostTable.createdAt, workOrderCostTable.id);
}

/** The exact opposite of rows that stand, on their own dates. */
export async function writeReversals(
  tx: Transaction,
  rows: readonly CostRow[],
  userId: string | null,
): Promise<void> {
  if (rows.length === 0) return;
  await tx.insert(workOrderCostTable).values(
    rows.map(({ id, createdAt: _at, ...row }) => ({
      ...row,
      id: createId(),
      amount: negate(row.amount, AMOUNT_SCALE),
      quantity: row.quantity === null ? null : negate(row.quantity),
      reversesId: id,
      createdBy: userId,
    })),
  );
}

/** What is still in the order: everything its rows add up to. */
export async function workInProgress(
  executor: Executor,
  orderId: string,
): Promise<string> {
  const [row] = await executor
    .select({
      amount: sql<string>`coalesce(sum(${workOrderCostTable.amount}), 0)`,
    })
    .from(workOrderCostTable)
    .where(eq(workOrderCostTable.workOrderId, orderId));
  return addDecimal(row?.amount ?? "0", "0", AMOUNT_SCALE);
}

export type LockedCostOrder = CostOrder & { projectId: string };

/** Locks orders in id order and returns them with their project now. */
export async function lockCostOrders(
  tx: Transaction,
  orderIds: Iterable<string>,
): Promise<Map<string, LockedCostOrder>> {
  const orders = new Map<string, LockedCostOrder>();
  for (const id of lockOrder(orderIds)) {
    const [row] = await tx
      .select({
        id: workOrderTable.id,
        workspaceId: workOrderTable.workspaceId,
        status: workOrderTable.status,
        projectId: taskTable.projectId,
      })
      .from(workOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(eq(workOrderTable.id, id))
      .limit(1)
      .for("update", { of: workOrderTable });
    if (row) orders.set(id, row);
  }
  return orders;
}

/** Takes what is left out of the order, as a variance or a write-off. */
export async function writeRest(
  tx: Transaction,
  input: {
    order: CostOrder;
    userId: string | null;
    entryDate: string;
    kind: "variance" | "write_off";
  },
): Promise<void> {
  const rest = await workInProgress(tx, input.order.id);
  if (isZero(rest)) return;
  await insertCosts(tx, input.order, await orderCurrency(tx, input.order), [
    {
      kind: input.kind,
      entryDate: input.entryDate,
      amount: negate(rest, AMOUNT_SCALE),
      sourceType: input.kind === "variance" ? "close" : "cancel",
      sourceId: input.order.id,
      createdBy: input.userId,
    },
  ]);
}

/**
 * A closed or cancelled order holds no cost. Something that changes after it
 * (an hour corrected, a document voided) settles at once, the same way.
 */
export async function settleIfFinished(
  tx: Transaction,
  order: CostOrder,
  userId: string | null,
): Promise<void> {
  if (order.status !== "closed" && order.status !== "cancelled") return;
  await writeRest(tx, {
    order,
    userId,
    entryDate: await workspaceToday(order.workspaceId, tx),
    kind: order.status === "closed" ? "variance" : "write_off",
  });
}

/** After the commit: open order pages refetch. No amount goes out. */
export function announceCosts(
  context: PostingContext,
  orders: Iterable<LockedCostOrder>,
) {
  for (const order of orders) {
    context.afterCommit(() =>
      publishProductionChange({
        workspaceId: order.workspaceId,
        recordType: WORK_ORDER_RECORD_TYPE,
        recordId: order.id,
        projectId: order.projectId,
      }),
    );
  }
}
