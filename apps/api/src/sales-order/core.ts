import { compareDecimal } from "@margaya/apps";
import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { requiredApprovalsFor } from "../approval-policy/service";
import { salesOrderLineTable, salesOrderTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { publishSalesChange, recordEvent } from "../sales/platform";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import type { PostingContext, Transaction } from "../utils/posting";
import { isOpenStatus, orderTotals, shippingStatus } from "./status";
import { ORDER_NOT_FOUND } from "./types";

// Loading and saving a sales order. Every write locks the order's row first
// and then reads its lines, so changes of one order run one at a time:
// shipments, invoices, approvals and voids all pass through that lock.

export type OrderRow = typeof salesOrderTable.$inferSelect;
export type OrderLineRow = typeof salesOrderLineTable.$inferSelect;

const inWorkspace = (workspaceId: string, orderId: string) =>
  and(
    eq(salesOrderTable.id, orderId),
    eq(salesOrderTable.workspaceId, workspaceId),
  );

export async function loadOrder(
  executor: Executor,
  workspaceId: string,
  orderId: string,
): Promise<OrderRow> {
  const [row] = await executor
    .select()
    .from(salesOrderTable)
    .where(inWorkspace(workspaceId, orderId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  return row;
}

/** The order, locked until the transaction ends; undefined when missing. */
export async function lockOrderRow(
  tx: Transaction,
  workspaceId: string,
  orderId: string,
): Promise<OrderRow | undefined> {
  const [row] = await tx
    .select()
    .from(salesOrderTable)
    .where(inWorkspace(workspaceId, orderId))
    .for("update");
  return row;
}

export function loadOrderLines(
  executor: Executor,
  orderId: string,
): Promise<OrderLineRow[]> {
  return executor
    .select()
    .from(salesOrderLineTable)
    .where(eq(salesOrderLineTable.orderId, orderId))
    .orderBy(asc(salesOrderLineTable.position), asc(salesOrderLineTable.id));
}

/**
 * Saves `set` and works the shipping status out again from the lines. Draft,
 * in approval, closed and cancelled orders keep their status.
 */
export async function saveOrder(
  tx: Transaction,
  order: OrderRow,
  set: Partial<typeof salesOrderTable.$inferInsert>,
): Promise<{ order: OrderRow; lines: OrderLineRow[] }> {
  const lines = await loadOrderLines(tx, order.id);
  const wanted = set.status ?? order.status;
  const [saved] = await tx
    .update(salesOrderTable)
    .set({
      ...set,
      status: isOpenStatus(wanted) ? shippingStatus(lines) : wanted,
      updatedAt: new Date(),
    })
    .where(eq(salesOrderTable.id, order.id))
    .returning();
  if (!saved) throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  return { order: saved, lines };
}

/** One entry of the order's history. Never pass prices or totals. */
export function orderHistory(
  tx: Transaction,
  order: Pick<OrderRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes?: Record<string, unknown> | null,
) {
  return recordEvent(tx, {
    workspaceId: order.workspaceId,
    recordType: SALES_ORDER_RECORD_TYPE,
    recordId: order.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

/** Tells open clients, after the commit, that the order changed. */
export function announceOrder(
  context: Pick<PostingContext, "afterCommit">,
  order: Pick<OrderRow, "id" | "workspaceId">,
) {
  context.afterCommit(() =>
    publishSalesChange({
      workspaceId: order.workspaceId,
      recordType: SALES_ORDER_RECORD_TYPE,
      recordId: order.id,
    }),
  );
}

/** The approval policy that covers this total, or null. */
export const approvalPolicyFor = (
  executor: Executor,
  order: Pick<OrderRow, "workspaceId" | "currency">,
  amount: string,
) =>
  requiredApprovalsFor(executor, {
    workspaceId: order.workspaceId,
    recordType: SALES_ORDER_RECORD_TYPE,
    amount,
    currency: order.currency,
  });

/**
 * The approval the order needs now, or null: always for a draft a policy
 * covers, and again once a confirmed order costs more than was approved.
 */
export async function neededApproval(
  executor: Executor,
  order: OrderRow,
  lines: readonly OrderLineRow[],
) {
  const { total } = orderTotals(order, lines);
  if (
    order.confirmedAt &&
    order.approvedTotal !== null &&
    compareDecimal(total, order.approvedTotal, 4) <= 0
  ) {
    return null;
  }
  const policy = await approvalPolicyFor(executor, order, total);
  return policy ? { policy, total } : null;
}

/** Whether an open order waits for an approval nobody asked for yet. */
export async function needsApprovalAgain(
  executor: Executor,
  order: OrderRow,
  lines: readonly OrderLineRow[],
): Promise<boolean> {
  if (!isOpenStatus(order.status)) return false;
  return (await neededApproval(executor, order, lines)) !== null;
}
