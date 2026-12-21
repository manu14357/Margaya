import { and, asc, desc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  purchaseOrderLineTable,
  purchaseOrderRevisionTable,
  purchaseOrderTable,
  purchasingSettingsTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { publishPurchasingChange, recordEvent } from "../purchasing/platform";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import type { PostingContext, Transaction } from "../utils/posting";
import { orderTotals } from "./money";
import { isOpenStatus, receivingStatus } from "./status";
import { ORDER_NOT_FOUND } from "./types";

// Loading and saving a purchase order. Every write locks the order's row
// first, then reads its lines, so changes to one order run one at a time:
// receipts, amendments, approvals and voids all pass through that lock.

export type OrderRow = typeof purchaseOrderTable.$inferSelect;
export type OrderLineRow = typeof purchaseOrderLineTable.$inferSelect;

export async function loadOrder(
  executor: Executor,
  workspaceId: string,
  orderId: string,
): Promise<OrderRow> {
  const [row] = await executor
    .select()
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, orderId),
        eq(purchaseOrderTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  return row;
}

/** The order, locked until the transaction ends; undefined when missing. */
export async function lockPurchaseOrder(
  tx: Transaction,
  workspaceId: string,
  orderId: string,
): Promise<OrderRow | undefined> {
  const [row] = await tx
    .select()
    .from(purchaseOrderTable)
    .where(
      and(
        eq(purchaseOrderTable.id, orderId),
        eq(purchaseOrderTable.workspaceId, workspaceId),
      ),
    )
    .for("update");
  return row;
}

export function loadOrderLines(
  executor: Executor,
  orderId: string,
): Promise<OrderLineRow[]> {
  return executor
    .select()
    .from(purchaseOrderLineTable)
    .where(eq(purchaseOrderLineTable.orderId, orderId))
    .orderBy(
      asc(purchaseOrderLineTable.position),
      asc(purchaseOrderLineTable.id),
    );
}

/**
 * Works the total and the receiving status out again after any change to
 * the order or its lines, and saves them with `set`. Draft, in approval,
 * closed and cancelled orders keep their status.
 */
export async function saveOrder(
  tx: Transaction,
  order: OrderRow,
  set: Partial<typeof purchaseOrderTable.$inferInsert>,
): Promise<{ order: OrderRow; lines: OrderLineRow[] }> {
  const lines = await loadOrderLines(tx, order.id);
  const next = { ...order, ...set };
  const totals = orderTotals({
    currency: next.currency,
    lines,
    shippingCost: next.shippingCost,
    taxAmount: next.taxAmount,
  });
  const { total } = totals;
  // Lines with tax codes decide the tax; it is kept on the order.
  const values =
    totals.taxes.length > 0 ? { ...set, taxAmount: totals.taxAmount } : set;
  const status = isOpenStatus(next.status)
    ? receivingStatus(lines)
    : next.status;
  const [saved] = await tx
    .update(purchaseOrderTable)
    .set({ ...values, total, status, updatedAt: new Date() })
    .where(eq(purchaseOrderTable.id, order.id))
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
    recordType: PURCHASE_ORDER_RECORD_TYPE,
    recordId: order.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

/** Tells open clients, after the commit, that the order changed. */
export function announceOrder(
  context: Pick<PostingContext, "afterCommit">,
  order: Pick<OrderRow, "id" | "workspaceId" | "projectId">,
) {
  context.afterCommit(() =>
    publishPurchasingChange({
      workspaceId: order.workspaceId,
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      recordId: order.id,
      projectId: order.projectId,
    }),
  );
}

export type PurchasingRules = {
  overReceiptTolerancePct: string;
  overReceiptWithinTolerance: "warn" | "silent";
  requirePromisedDate: boolean;
  approvalProjectId: string | null;
  defaultTerms: string | null;
};

/** The workspace's purchasing settings, or their defaults. */
export async function loadPurchasingRules(
  executor: Executor,
  workspaceId: string,
): Promise<PurchasingRules> {
  const [row] = await executor
    .select()
    .from(purchasingSettingsTable)
    .where(eq(purchasingSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    overReceiptTolerancePct: row?.overReceiptTolerancePct ?? "0",
    overReceiptWithinTolerance: row?.overReceiptWithinTolerance ?? "warn",
    requirePromisedDate: row?.requirePromisedDate ?? false,
    approvalProjectId: row?.approvalProjectId ?? null,
    defaultTerms: row?.defaultTerms ?? null,
  };
}

/** The last released revision, or null before the first release. */
export async function lastRevision(executor: Executor, orderId: string) {
  const [row] = await executor
    .select()
    .from(purchaseOrderRevisionTable)
    .where(eq(purchaseOrderRevisionTable.orderId, orderId))
    .orderBy(desc(purchaseOrderRevisionTable.revision))
    .limit(1);
  return row ?? null;
}
