import { compareDecimal, roundDecimal } from "@margaya/apps";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  itemTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  siteTable,
  supplierContactTable,
  supplierLocationTable,
  taskTable,
  unitTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { removeRecordData } from "../purchasing/platform";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { retakeReturnedQuote, returnOrderedQuote } from "../rfq/orders";
import { revokeShareLinks } from "../share-link/service";
import { inItemOrder, recordSupplierPrice } from "../supplier/lookup";
import { assertPreflight, type PostingProblem } from "../utils/posting";
import {
  acknowledgeInHistory,
  assertAllowed,
  type OrderCall,
  onOrder,
  publishOrderEvent,
  publishStatusChange,
} from "./action";
import {
  announceOrder,
  lastRevision,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { createPurchaseOrder } from "./create";
import { exceedsApproval } from "./release";
import { readSnapshot } from "./snapshot";
import { isLineComplete, outstandingQuantity } from "./status";
import { LINE_NOT_FOUND } from "./types";

// Everything that moves an order besides releasing and receiving it.

function lineName(line: OrderLineRow) {
  return line.description;
}

/** Opens a released order for changes; receipts wait until it is settled. */
export async function amendOrder(
  call: OrderCall & { reason: string },
): Promise<void> {
  await onOrder(call, "order_amend", async (order, lines, context) => {
    assertAllowed("amend", order, lines);
    await saveOrder(context.tx, order, {
      amending: true,
      changeReason: call.reason,
      updatedBy: call.userId,
    });
    await orderHistory(context.tx, order, "change_started", call.userId, {
      reason: call.reason,
    });
    announceOrder(context, order);
  });
}

async function existing(
  executor: Executor,
  table:
    | typeof itemTable
    | typeof unitTable
    | typeof taskTable
    | typeof siteTable
    | typeof supplierContactTable
    | typeof supplierLocationTable,
  ids: readonly (string | null)[],
): Promise<(id: string | null) => string | null> {
  const wanted = [...new Set(ids.filter((id) => id !== null))];
  const rows = wanted.length
    ? await executor
        .select({ id: table.id })
        .from(table)
        .where(inArray(table.id, wanted))
    : [];
  const found = new Set(rows.map((row) => row.id));
  return (id) => (id && found.has(id) ? id : null);
}

/**
 * Drops an unfinished change: the order says again what its last revision
 * says. What arrived, and the dates promised since, stay. A line taken out
 * during the change comes back with its own id, so its receipts still fit.
 */
export async function discardAmendment(call: OrderCall): Promise<void> {
  await onOrder(call, "order_discard_change", async (order, lines, context) => {
    const { tx } = context;
    assertAllowed("discard_amendment", order, lines);
    const revision = await lastRevision(tx, order.id);
    if (!revision) throw new Error("A released order has no revision");
    const said = readSnapshot(revision.snapshot);
    const item = await existing(
      tx,
      itemTable,
      said.lines.map((line) => line.itemId),
    );
    const unit = await existing(
      tx,
      unitTable,
      said.lines.map((line) => line.unitId),
    );
    const task = await existing(
      tx,
      taskTable,
      said.lines.map((line) => line.taskId),
    );
    const contact = await existing(tx, supplierContactTable, [
      said.contact?.id ?? null,
    ]);
    const location = await existing(tx, supplierLocationTable, [
      said.locationId,
    ]);
    const site = await existing(tx, siteTable, [said.shipToSiteId]);

    await tx.delete(purchaseOrderLineTable).where(
      and(
        eq(purchaseOrderLineTable.orderId, order.id),
        notInArray(
          purchaseOrderLineTable.id,
          said.lines.map((line) => line.id),
        ),
      ),
    );
    const here = new Set(lines.map((line) => line.id));
    for (const line of said.lines) {
      const itemId = item(line.itemId);
      const values = {
        position: line.position,
        kind: line.kind === "item" && !itemId ? ("text" as const) : line.kind,
        itemId,
        description: line.description,
        supplierPartNumber: line.supplierPartNumber,
        quantity: line.quantity,
        unitId: unit(line.unitId),
        conversionFactor: line.conversionFactor,
        unitPrice: line.unitPrice,
        setupPrice: line.setupPrice,
        requiredDate: line.requiredDate,
        taskId: task(line.taskId),
        note: line.note,
      };
      if (here.has(line.id)) {
        await tx
          .update(purchaseOrderLineTable)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(purchaseOrderLineTable.id, line.id));
      } else {
        await tx.insert(purchaseOrderLineTable).values({
          ...values,
          id: line.id,
          workspaceId: order.workspaceId,
          orderId: order.id,
          promisedDate: line.promisedDate,
        });
      }
    }
    const { order: saved } = await saveOrder(tx, order, {
      amending: false,
      changeReason: null,
      requiredDate: said.requiredDate,
      orderDate: said.orderDate,
      paymentTerms: said.paymentTerms,
      shippingMethod: said.shippingMethod ?? null,
      incoterm: said.incoterm ?? null,
      carrier: said.carrier ?? null,
      supplierNotes: said.supplierNotes,
      shippingCost: said.shippingCost,
      taxAmount: said.taxAmount,
      contactId: contact(said.contact?.id ?? null),
      locationId: location(said.locationId),
      shipToSiteId: site(said.shipToSiteId),
      shipToText: said.shipToText,
      updatedBy: call.userId,
    });
    await orderHistory(tx, order, "change_dropped", call.userId);
    announceOrder(context, order);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/** What closing leaves behind: a warning when goods are still to come. */
export function closingProblems(
  lines: readonly OrderLineRow[],
): PostingProblem[] {
  const open = lines.filter((line) => !isLineComplete(line));
  if (open.length === 0) return [];
  return [
    {
      code: "lines_outstanding",
      severity: "warn",
      message:
        open.length === 1
          ? "1 line has not fully arrived. Nothing more can be received once the order is closed."
          : `${open.length} lines have not fully arrived. Nothing more can be received once the order is closed.`,
      values: { count: open.length },
    },
  ];
}

export async function closeOrder(
  call: OrderCall & {
    reason?: string | null;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<void> {
  await onOrder(call, "order_close", async (order, lines, context) => {
    const { tx } = context;
    assertAllowed("close", order, lines);
    const { acknowledged } = assertPreflight(
      closingProblems(lines),
      call.acknowledgedWarnings,
    );
    const reason = call.reason?.trim() || null;
    const { order: saved } = await saveOrder(tx, order, {
      status: "closed",
      closedAt: new Date(),
      closedBy: call.userId,
      closeReason: reason,
      updatedBy: call.userId,
    });
    await acknowledgeInHistory(tx, order, call.userId, acknowledged);
    await orderHistory(tx, order, "closed", call.userId, { reason });
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/**
 * Calls an order off. The quote it was made from can be ordered again; the
 * order keeps naming it, so opening the order again finds it.
 */
export async function cancelOrder(
  call: OrderCall & { reason?: string | null },
): Promise<void> {
  await onOrder(call, "order_cancel", async (order, lines, context) => {
    assertAllowed("cancel", order, lines);
    const reason = call.reason?.trim() || null;
    const { order: saved } = await saveOrder(context.tx, order, {
      status: "cancelled",
      closedAt: new Date(),
      closedBy: call.userId,
      closeReason: reason,
      updatedBy: call.userId,
    });
    await orderHistory(context.tx, order, "cancelled", call.userId, { reason });
    if (order.supplierQuoteId) {
      await returnOrderedQuote(context, {
        workspaceId: order.workspaceId,
        userId: call.userId,
        quoteId: order.supplierQuoteId,
        order,
      });
    }
    // Opened again, it is released anew and shared with a new link.
    await revokeShareLinks(context, {
      workspaceId: order.workspaceId,
      userId: call.userId,
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      recordId: order.id,
    });
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/**
 * Opens a closed order again at the status its receipts give it, or a
 * cancelled one as a draft: the supplier was told it is off, so it is
 * released, and approved, anew. A cancelled order takes its quote back. When
 * that was used or changed meanwhile, the order opens without it and its
 * history says so: an order stands on its own lines, not on the quote.
 */
export async function reopenOrder(call: OrderCall): Promise<void> {
  await onOrder(call, "order_reopen", async (order, lines, context) => {
    assertAllowed("reopen", order, lines);
    const cancelled = order.status === "cancelled";
    const lostQuote =
      cancelled && order.supplierQuoteId
        ? await retakeReturnedQuote(context, {
            workspaceId: order.workspaceId,
            userId: call.userId,
            quoteId: order.supplierQuoteId,
            order,
          })
        : null;
    const { order: saved } = await saveOrder(context.tx, order, {
      status: cancelled ? "draft" : "released",
      ...(lostQuote ? { supplierQuoteId: null } : {}),
      closedAt: null,
      closedBy: null,
      closeReason: null,
      updatedBy: call.userId,
    });
    await orderHistory(context.tx, order, "reopened", call.userId);
    if (lostQuote) {
      await orderHistory(
        context.tx,
        order,
        "quote_unlinked",
        call.userId,
        lostQuote,
      );
    }
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/**
 * Closes one line short: the rest is not coming and is not paid for. Opening
 * it again expects the rest, so it is refused where that costs more than was
 * approved. Voiding a receipt never changes this mark.
 */
export async function setLineShortClosed(
  call: OrderCall & {
    lineId: string;
    shortClosed: boolean;
    reason?: string | null;
  },
): Promise<void> {
  await onOrder(call, "order_short_close", async (order, lines, context) => {
    const { tx } = context;
    assertAllowed("short_close", order, lines);
    const line = lines.find((entry) => entry.id === call.lineId);
    if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
    if (call.shortClosed === (line.shortClosedAt !== null)) return;
    if (call.shortClosed && isLineComplete(line)) {
      throw new HTTPException(409, {
        message: "Everything on this line has arrived already",
      });
    }
    if (
      !call.shortClosed &&
      (await exceedsApproval(
        tx,
        order,
        lines.map((entry) =>
          entry.id === line.id ? { ...entry, shortClosedAt: null } : entry,
        ),
      ))
    ) {
      throw new HTTPException(409, {
        message:
          "With this line open the order costs more than was approved. Change the order instead",
      });
    }
    await tx
      .update(purchaseOrderLineTable)
      .set({
        shortClosedAt: call.shortClosed ? new Date() : null,
        shortClosedBy: call.shortClosed ? call.userId : null,
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrderLineTable.id, line.id));
    const { order: saved } = await saveOrder(tx, order, {
      updatedBy: call.userId,
    });
    await orderHistory(
      tx,
      order,
      call.shortClosed ? "line_closed_short" : "line_opened",
      call.userId,
      {
        line: lineName(line),
        ...(call.shortClosed
          ? {
              outstanding: outstandingQuantity(line),
              ...(call.reason?.trim() ? { reason: call.reason.trim() } : {}),
            }
          : {}),
      },
    );
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, call.userId);
  });
}

/**
 * Deletes a draft that was never released; anything else is cancelled. The
 * quote it was made from can be ordered again.
 */
export async function deleteOrder(call: OrderCall): Promise<void> {
  await onOrder(call, "order_delete", async (order, lines, context) => {
    const { tx } = context;
    assertAllowed("delete", order, lines);
    if (order.supplierQuoteId) {
      await returnOrderedQuote(context, {
        workspaceId: order.workspaceId,
        userId: call.userId,
        quoteId: order.supplierQuoteId,
        order,
      });
    }
    await removeRecordData(tx, {
      workspaceId: order.workspaceId,
      recordType: PURCHASE_ORDER_RECORD_TYPE,
      recordId: order.id,
    });
    await tx
      .delete(purchaseOrderTable)
      .where(eq(purchaseOrderTable.id, order.id));
    await orderHistory(tx, order, "deleted", call.userId, {
      number: order.number,
    });
    announceOrder(context, order);
    publishOrderEvent(context, "purchase_order.deleted", order, call.userId);
  });
}

/** A new draft with the same supplier, terms and lines; no dates. */
export async function duplicateOrder(
  call: OrderCall,
): Promise<{ id: string; number: string }> {
  const { result } = await onOrder(
    call,
    "order_duplicate",
    async (order, lines, context) =>
      createPurchaseOrder(context, {
        workspaceId: order.workspaceId,
        userId: call.userId,
        supplierId: order.supplierId,
        contactId: order.contactId,
        locationId: order.locationId,
        currency: order.currency,
        shipToSiteId: order.shipToSiteId,
        shipToText: order.shipToText,
        paymentTerms: order.paymentTerms,
        shippingMethod: order.shippingMethod,
        incoterm: order.incoterm,
        carrier: order.carrier,
        supplierNotes: order.supplierNotes,
        shippingCost: roundDecimal(order.shippingCost, 4),
        taxAmount: roundDecimal(order.taxAmount, 4),
        projectId: order.projectId,
        lines: lines.map((line) => ({
          kind: line.kind,
          itemId: line.itemId,
          description: line.description,
          supplierPartNumber: line.supplierPartNumber,
          quantity: roundDecimal(line.quantity),
          unitId: line.unitId,
          conversionFactor: line.itemId ? line.conversionFactor : null,
          unitPrice: line.unitPrice,
          setupPrice: line.setupPrice,
          note: line.note,
        })),
      }),
  );
  return result;
}

/** What saving an order's prices writes: lines with an item and a price. */
export function orderPriceInputs(
  order: Pick<OrderRow, "workspaceId" | "supplierId" | "currency">,
  lines: readonly OrderLineRow[],
) {
  const priced = lines.filter(
    (line) => line.itemId && compareDecimal(line.unitPrice, "0") > 0,
  );
  return inItemOrder(priced).map((line) => ({
    workspaceId: order.workspaceId,
    supplierId: order.supplierId,
    itemId: line.itemId ?? "",
    quantity: roundDecimal(line.quantity),
    unitPrice: roundDecimal(line.unitPrice),
    currency: order.currency,
    purchaseUnitId: line.unitId,
    conversionFactor: line.conversionFactor,
    supplierPartNumber: line.supplierPartNumber,
  }));
}

/**
 * Keeps the prices of a released order in the supplier's price list, so the
 * next order starts from them. Lines without an item or a price are skipped.
 */
export async function saveOrderPrices(
  call: OrderCall,
): Promise<{ saved: number }> {
  const { result } = await onOrder(
    call,
    "order_save_prices",
    async (order, lines, context) => {
      if (order.revision === 0 || order.amending) {
        throw new HTTPException(409, {
          message: "Release the order first, then save its prices",
        });
      }
      const inputs = orderPriceInputs(order, lines);
      for (const input of inputs) {
        await recordSupplierPrice(context, {
          ...input,
          userId: call.userId,
          source: "order",
          sourceId: order.id,
        });
      }
      await orderHistory(context.tx, order, "prices_saved", call.userId, {
        lines: inputs.length,
      });
      return { saved: inputs.length };
    },
  );
  return result;
}
