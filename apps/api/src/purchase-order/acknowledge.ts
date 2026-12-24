import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { purchaseOrderLineTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { INPUT_DAY_MESSAGE, isInputDay } from "../utils/calendar-date";
import type { PostingContext } from "../utils/posting";
import { publishOrderEvent } from "./action";
import {
  announceOrder,
  lastRevision,
  loadOrder,
  loadOrderLines,
  lockPurchaseOrder,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { notifyOrderConfirmed } from "./notify";
import { readSnapshot } from "./snapshot";
import { isLineComplete, stateAllows } from "./status";
import { MAX_NOTES, MAX_TEXT, ORDER_NOT_FOUND } from "./types";

// The supplier's answer to an order: "we have it, and it comes on this
// day". Given on the public order page, or written down by the buyer after
// a call. It confirms the last released revision; the next revision asks
// again (release.ts clears it).

/**
 * Only a released order that nobody is changing can be confirmed, and only
 * while something is still to come: the supplier says when it arrives.
 */
export function canAcknowledge(order: OrderRow): boolean {
  return order.status !== "received" && stateAllows("confirm", order, []);
}

/** What a supplier may see of an order. No internal notes, no people here. */
export type SupplierOrderView = {
  number: string;
  revision: number;
  currency: string;
  orderDate: string | null;
  requiredDate: string | null;
  promisedDate: string | null;
  supplierReference: string | null;
  paymentTerms: string | null;
  supplierNotes: string | null;
  supplierName: string;
  contactName: string | null;
  buyerName: string | null;
  shipTo: string | null;
  shippingCost: string;
  taxAmount: string;
  subtotal: string;
  total: string;
  acknowledgedAt: Date | null;
  acknowledgedBy: string | null;
  acknowledgementNote: string | null;
  /** False once closed, or while the buyer changes the order. */
  canAcknowledge: boolean;
  lines: {
    id: string;
    itemNumber: string | null;
    description: string;
    supplierPartNumber: string | null;
    quantity: string;
    unitCode: string | null;
    unitPrice: string;
    setupPrice: string;
    amount: string;
    requiredDate: string | null;
    promisedDate: string | null;
    note: string | null;
  }[];
};

/**
 * The order as the supplier agreed to see it: its last released revision,
 * with the dates promised since. Null when it was never released or was
 * cancelled; the public page then answers its neutral 404.
 */
export async function supplierOrderView(
  executor: Executor,
  input: { workspaceId: string; orderId: string },
): Promise<SupplierOrderView | null> {
  const order = await loadOrder(executor, input.workspaceId, input.orderId);
  const revision = await lastRevision(executor, order.id);
  if (!revision || order.status === "cancelled" || order.status === "draft") {
    return null;
  }
  const said = readSnapshot(revision.snapshot);
  const promised = new Map(
    (await loadOrderLines(executor, order.id)).map((line) => [
      line.id,
      line.promisedDate,
    ]),
  );
  return {
    number: said.number,
    revision: said.revision,
    currency: said.currency,
    orderDate: said.orderDate,
    requiredDate: said.requiredDate,
    promisedDate: order.promisedDate,
    supplierReference: order.supplierReference,
    paymentTerms: said.paymentTerms,
    supplierNotes: said.supplierNotes,
    supplierName: said.supplier.name,
    contactName: said.contact?.name ?? null,
    buyerName: said.buyer?.name ?? null,
    shipTo: said.shipTo,
    shippingCost: said.shippingCost,
    taxAmount: said.taxAmount,
    subtotal: said.subtotal,
    total: said.total,
    acknowledgedAt: order.acknowledgedAt,
    acknowledgedBy: order.acknowledgedBy,
    acknowledgementNote: order.acknowledgementNote,
    canAcknowledge: canAcknowledge(order),
    lines: said.lines.map((line) => ({
      id: line.id,
      itemNumber: line.itemNumber,
      description: line.description,
      supplierPartNumber: line.supplierPartNumber,
      quantity: line.quantity,
      unitCode: line.unitCode,
      unitPrice: line.unitPrice,
      setupPrice: line.setupPrice,
      amount: line.amount,
      requiredDate: line.requiredDate ?? said.requiredDate,
      promisedDate: promised.get(line.id) ?? null,
      note: line.note,
    })),
  };
}

/**
 * `order` for the supplier's own answer: nothing arrives before it was
 * ordered. A day the order says already may stand, however odd.
 */
function checkedDate(
  value: string | null | undefined,
  order: OrderRow | null,
  saved: string | null = null,
): string | null {
  if (!value) return null;
  if (!isInputDay(value)) {
    throw new HTTPException(400, {
      message: `promisedDate: ${INPUT_DAY_MESSAGE}`,
    });
  }
  const known = [saved, order?.promisedDate, order?.requiredDate];
  if (order?.orderDate && value < order.orderDate && !known.includes(value)) {
    throw new HTTPException(400, {
      message: "promisedDate: choose a day from the order date on",
    });
  }
  return value;
}

/**
 * Writes the supplier's confirmation, in the caller's transaction, under the
 * order's lock. `promisedDate` is the whole order's date; `lines` are the
 * exceptions. Dates of lines that already arrived are left alone. Answers
 * 409 when the order can't be confirmed now, or was released again since the
 * `revision` the supplier read. Confirming again replaces the
 * earlier answer.
 */
export async function acknowledgeOrder(
  context: PostingContext,
  input: {
    workspaceId: string;
    orderId: string;
    /** Who confirmed, as they typed it. */
    name: string;
    note?: string | null;
    /** The revision on the supplier's page. */
    revision?: number;
    promisedDate?: string | null;
    lines?: readonly { lineId: string; promisedDate: string | null }[];
    /** The member writing it down; null for the supplier on the link. */
    userId?: string | null;
    /** The supplier portal account that confirmed; kept in the history. */
    portalAccountId?: string;
  },
): Promise<{ acknowledgedAt: Date }> {
  const { tx } = context;
  const order = await lockPurchaseOrder(tx, input.workspaceId, input.orderId);
  if (!order) throw new HTTPException(404, { message: ORDER_NOT_FOUND });
  if (!canAcknowledge(order)) {
    throw new HTTPException(409, {
      message: "This order can't be confirmed right now",
    });
  }
  if (input.revision !== undefined && input.revision !== order.revision) {
    throw new HTTPException(409, {
      message: "The order changed since you opened it. Check it again",
    });
  }
  const name = input.name.trim().slice(0, MAX_TEXT);
  if (!name) throw new HTTPException(400, { message: "name: required" });
  const note = input.note?.trim().slice(0, MAX_NOTES) || null;
  // The buyer may write down whatever was agreed on the phone.
  const answered = input.userId ? null : order;
  const promisedDate = checkedDate(input.promisedDate, answered);
  const lines = new Map(
    (await loadOrderLines(tx, order.id)).map((line) => [line.id, line]),
  );
  for (const answer of input.lines ?? []) {
    const line = lines.get(answer.lineId);
    if (!line) {
      throw new HTTPException(400, {
        message: "lines: not a line of this order",
      });
    }
    if (isLineComplete(line)) continue;
    await tx
      .update(purchaseOrderLineTable)
      .set({
        promisedDate: checkedDate(
          answer.promisedDate,
          answered,
          line.promisedDate,
        ),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(purchaseOrderLineTable.id, line.id),
          eq(purchaseOrderLineTable.orderId, order.id),
        ),
      );
  }
  const acknowledgedAt = new Date();
  await saveOrder(tx, order, {
    acknowledgedAt,
    acknowledgedBy: name,
    acknowledgementNote: note,
    ...(promisedDate ? { promisedDate } : {}),
  });
  await orderHistory(tx, order, "confirmed", input.userId ?? null, {
    by: name,
    promisedDate: promisedDate ?? order.promisedDate,
    ...(note ? { note } : {}),
    ...(input.portalAccountId
      ? { portalAccountId: input.portalAccountId }
      : {}),
  });
  announceOrder(context, order);
  // The supplier's name stays out: only that it was confirmed, and when.
  publishOrderEvent(
    context,
    "purchase_order.confirmed",
    order,
    input.userId ?? null,
    { revision: order.revision },
  );
  if (!input.userId) {
    context.afterCommit(() => notifyOrderConfirmed(order, name));
  }
  return { acknowledgedAt };
}
