import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { configurationsOf } from "../configurator/uses";
import { customerProblems, loadCustomer } from "../customer/service";
import {
  columnTable,
  salesInvoiceTable,
  salesOrderLineTable,
  salesOrderTable,
  salesOrderWorkTable,
  taskTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { removeRecordData } from "../sales/platform";
import { SALES_EVENTS, SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { revokeShareLinks } from "../share-link/service";
import { assertPreflight, type PostingProblem } from "../utils/posting";
import {
  acknowledgeInHistory,
  assertAllowed,
  type OrderCall,
  onOrder,
  publishStatusChange,
  tellOrder,
} from "./action";
import { askForApproval } from "./approval";
import { planCancelWork } from "./cancel-work";
import {
  announceOrder,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { settleTotal } from "./edit";
import { claimQuote, createOrder } from "./service";
import { isLineShipped, quantityToInvoice, quantityToShip } from "./status";
import { LINE_NOT_FOUND } from "./types";

// Everything that moves an order besides confirming and shipping it.

const isZero = (value: string) => compareDecimal(value, "0") === 0;

/** What closing leaves behind: goods not sent, pieces not invoiced. */
async function closingProblems(
  executor: Executor,
  order: Pick<OrderRow, "workspaceId">,
  lines: readonly OrderLineRow[],
): Promise<PostingProblem[]> {
  const problems: PostingProblem[] = [];
  const toShip = lines.filter((line) => !isLineShipped(line)).length;
  if (toShip > 0) {
    problems.push({
      code: "lines_to_ship",
      severity: "warn",
      message:
        toShip === 1
          ? "1 line has not fully shipped. Nothing more ships once the order is closed."
          : `${toShip} lines have not fully shipped. Nothing more ships once the order is closed.`,
      values: { count: toShip },
    });
  }
  const toInvoice = lines.filter(
    (line) => !isZero(quantityToInvoice(line)),
  ).length;
  if (toInvoice === 0) return problems;
  // Only where somebody makes invoices here at all.
  const [used] = await executor
    .select({ id: salesInvoiceTable.id })
    .from(salesInvoiceTable)
    .where(eq(salesInvoiceTable.workspaceId, order.workspaceId))
    .limit(1);
  if (used) {
    problems.push({
      code: "lines_to_invoice",
      severity: "warn",
      message:
        toInvoice === 1
          ? "1 line has not been fully invoiced."
          : `${toInvoice} lines have not been fully invoiced.`,
      values: { count: toInvoice },
    });
  }
  return problems;
}

export async function closeOrder(
  call: OrderCall & { acknowledgedWarnings?: readonly string[] },
): Promise<void> {
  await onOrder(call, "order_close", async (order, lines, context) => {
    const { tx } = context;
    await assertAllowed(tx, "close", order, lines);
    const { acknowledged } = assertPreflight(
      await closingProblems(tx, order, lines),
      call.acknowledgedWarnings,
    );
    const { order: saved } = await saveOrder(tx, order, {
      status: "closed",
      closedAt: new Date(),
      closedBy: call.userId,
      updatedBy: call.userId,
    });
    await acknowledgeInHistory(tx, order, call.userId, acknowledged);
    await orderHistory(tx, order, "closed", call.userId);
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/**
 * Tasks and work orders made for the order that people still work on,
 * leaving out the ones cancelled with it (`cancelled`).
 */
async function cancellingProblems(
  executor: Executor,
  orderId: string,
  cancelled: readonly string[] = [],
): Promise<PostingProblem[]> {
  const [row] = await executor
    .select({ count: sql<number>`count(*)::int` })
    .from(salesOrderWorkTable)
    .innerJoin(
      salesOrderLineTable,
      eq(salesOrderLineTable.id, salesOrderWorkTable.lineId),
    )
    .innerJoin(taskTable, eq(taskTable.id, salesOrderWorkTable.taskId))
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(
      and(
        eq(salesOrderLineTable.orderId, orderId),
        isNull(taskTable.deletedAt),
        sql`coalesce(${columnTable.group}, '') not in ('completed', 'cancelled')`,
        cancelled.length > 0
          ? notInArray(salesOrderWorkTable.id, [...cancelled])
          : undefined,
      ),
    );
  const count = row?.count ?? 0;
  if (count === 0) return [];
  return [
    {
      code: "work_open",
      severity: "warn",
      message:
        count === 1
          ? "1 task or work order for this order is still open. It stays open."
          : `${count} tasks or work orders for this order are still open. They stay open.`,
      values: { count },
    },
  ];
}

/**
 * Calls a confirmed order off. Refused once anything shipped or was invoiced;
 * a draft is deleted instead. Its quote can be ordered again. The linked
 * work in `cancelWork` (sales order work ids the route has authorized) is
 * cancelled in the same transaction, its own warnings asked with the order's.
 */
export async function cancelOrder(
  call: OrderCall & {
    reason?: string | null;
    acknowledgedWarnings?: readonly string[];
    cancelWork?: readonly string[];
  },
): Promise<void> {
  await onOrder(call, "order_cancel", async (order, lines, context) => {
    const { tx } = context;
    await assertAllowed(tx, "cancel", order, lines);
    const picked = call.cancelWork ?? [];
    const work = await planCancelWork(context, {
      workspaceId: order.workspaceId,
      orderId: order.id,
      ids: picked,
    });
    const { acknowledged } = assertPreflight(
      [...(await cancellingProblems(tx, order.id, picked)), ...work.problems],
      call.acknowledgedWarnings,
    );
    const reason = call.reason?.trim() || null;
    const { order: saved } = await saveOrder(tx, order, {
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledBy: call.userId,
      cancelReason: reason,
      updatedBy: call.userId,
    });
    await acknowledgeInHistory(tx, order, call.userId, acknowledged);
    await orderHistory(tx, order, "cancelled", call.userId, { reason });
    await work.run(call.userId, reason);
    await revokeShareLinks(context, {
      workspaceId: order.workspaceId,
      userId: call.userId,
      recordType: SALES_ORDER_RECORD_TYPE,
      recordId: order.id,
    });
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/**
 * Opens a closed or cancelled order again, at the status its shipments give
 * it, never as a draft. A cancelled one takes its quote back, which is
 * refused when the quote has another order by now.
 */
export async function reopenOrder(call: OrderCall): Promise<void> {
  await onOrder(call, "order_reopen", async (order, lines, context) => {
    const { tx } = context;
    await assertAllowed(tx, "reopen", order, lines);
    if (order.status === "cancelled") {
      assertPreflight(
        customerProblems(
          await loadCustomer(tx, order.workspaceId, order.customerId),
          "commit",
        ),
      );
      // Locked after the order here. A new order of the quote never waits for
      // a cancelled one, so the two can't block each other.
      if (order.quoteId) {
        await claimQuote(context, {
          workspaceId: order.workspaceId,
          quoteId: order.quoteId,
          exceptOrderId: order.id,
        });
      }
    }
    const { order: saved } = await saveOrder(tx, order, {
      status: "open",
      closedAt: null,
      closedBy: null,
      cancelledAt: null,
      cancelledBy: null,
      cancelReason: null,
      updatedBy: call.userId,
    });
    await orderHistory(tx, order, "reopened", call.userId);
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/**
 * Closes one line short: nothing more of it ships, and the customer pays for
 * what did. A charge nobody invoiced is dropped the same way. Voiding a
 * shipment never changes the mark. Opening the line again may cost more than
 * was approved, and then asks again.
 */
export async function setLineClosedShort(
  call: OrderCall & {
    lineId: string;
    closedShort: boolean;
    reason?: string | null;
  },
): Promise<void> {
  const { result: inApproval } = await onOrder(
    call,
    "order_short_close",
    async (order, lines, context) => {
      const { tx } = context;
      await assertAllowed(tx, "short_close", order, lines);
      const line = lines.find((entry) => entry.id === call.lineId);
      if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
      if (call.closedShort === (line.closedShortAt !== null)) return false;
      const charge = line.kind === "charge";
      if (
        call.closedShort &&
        (charge ? !isZero(line.invoicedQuantity) : isLineShipped(line))
      ) {
        throw new HTTPException(409, {
          message: charge
            ? "This charge has been invoiced already"
            : "Everything on this line has shipped already",
        });
      }
      const reason = call.reason?.trim() || null;
      await tx
        .update(salesOrderLineTable)
        .set({
          closedShortAt: call.closedShort ? new Date() : null,
          closedShortReason: call.closedShort ? reason : null,
          updatedAt: new Date(),
        })
        .where(eq(salesOrderLineTable.id, line.id));
      await orderHistory(
        tx,
        order,
        call.closedShort ? "line_closed_short" : "line_opened",
        call.userId,
        {
          line: line.description,
          ...(call.closedShort && !charge
            ? { outstanding: quantityToShip(line) }
            : {}),
          ...(call.closedShort && reason ? { reason } : {}),
        },
      );
      announceOrder(context, order);
      if (!call.closedShort) return settleTotal(context, order, call.userId);
      const { order: saved } = await saveOrder(tx, order, {
        updatedBy: call.userId,
      });
      publishStatusChange(context, order, saved, call.userId);
      return false;
    },
  );
  if (inApproval) await askForApproval(call);
}

/** Deletes a draft; anything confirmed is cancelled or closed instead. */
export async function deleteOrder(call: OrderCall): Promise<void> {
  await onOrder(call, "order_delete", async (order, lines, context) => {
    const { tx } = context;
    await assertAllowed(tx, "delete", order, lines);
    await removeRecordData(tx, {
      workspaceId: order.workspaceId,
      recordType: SALES_ORDER_RECORD_TYPE,
      recordId: order.id,
    });
    await tx.delete(salesOrderTable).where(eq(salesOrderTable.id, order.id));
    await orderHistory(tx, order, "deleted", call.userId, {
      number: order.number,
    });
    announceOrder(context, order);
    tellOrder(context, SALES_EVENTS.orderDeleted, order, call.userId);
  });
}

/** A new draft with the same customer, terms, prices and lines; no dates. */
export async function duplicateOrder(
  call: OrderCall,
): Promise<{ id: string; number: string }> {
  const { result } = await onOrder(
    call,
    "order_duplicate",
    async (order, lines, context) => {
      // A configured line is copied with its options.
      const configurations = await configurationsOf(
        context.tx,
        "sales_order_line",
        lines.map((line) => line.id),
      );
      return createOrder(context, {
        workspaceId: order.workspaceId,
        userId: call.userId,
        customerId: order.customerId,
        contactId: order.contactId,
        shipToId: order.shipToId,
        billToId: order.billToId,
        currency: order.currency,
        taxPercent: roundDecimal(order.taxPercent, 3),
        siteId: order.siteId,
        terms: order.terms,
        shippingMethod: order.shippingMethod,
        incoterm: order.incoterm,
        carrier: order.carrier,
        customerNotes: order.customerNotes,
        lines: lines.map((line) => ({
          kind: line.kind,
          itemId: line.itemId,
          description: line.description,
          customerPartNumber: line.customerPartNumber,
          unitId: line.unitId,
          quantity: roundDecimal(line.quantity),
          unitPrice: roundDecimal(line.unitPrice),
          discountPercent: roundDecimal(line.discountPercent, 3),
          priceSource: line.priceSource,
          fulfilment: line.fulfilment,
          note: line.note,
          configurationId: configurations.get(line.id)?.id,
        })),
      });
    },
  );
  return result;
}
