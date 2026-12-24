import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { customerProblems, loadCustomer } from "../customer/service";
import db from "../database";
import {
  type Incoterm,
  salesOrderLineTable,
  salesOrderTable,
} from "../database/schema";
import { dropShipOutstanding } from "../drop-ship/service";
import { loadStockItems, stockItemLabel } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import {
  postSourceDocument,
  registerDocumentSource,
} from "../inventory-document/post-source";
import type { LotQuantity } from "../lot/service";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import { unitsFromShipment, unshipUnits } from "../service-unit/service";
import { assertQuantityFitsItem } from "../unit/service";
import type { PostingProblem } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  assertAllowed,
  type OrderCall,
  onOrder,
  publishStatusChange,
} from "./action";
import {
  announceOrder,
  loadOrderLines,
  lockOrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { bad, checkedDecimal } from "./lines";
import { LINE_NOT_FOUND, ORDER_LINE_TARGET } from "./types";

// Shipping goods to the customer. The order keeps no shipment of its own: it
// posts an inventory shipment in one transaction with its own counters. The
// order's row is locked first, so two people shipping at once take turns and
// the second sees what the first booked. Quantities are in the item's unit.

export type ShipmentLineInput = {
  lineId: string;
  quantity: string;
  /** Left out: the item's usual bin at the site. */
  binId?: string | null;
  note?: string | null;
  /** Batch and serial items. */
  lots?: readonly LotQuantity[];
};

/**
 * Ships all of it or a part. Refused with every problem at once: a customer
 * on hold, more than is in stock, more than was ordered. The same idempotency
 * key answers with the first shipment and books nothing.
 */
export async function shipOrder(
  call: OrderCall & {
    /** Left out: the site the order ships from. */
    siteId?: string | null;
    /** YYYY-MM-DD; the workspace's today when left out. */
    postingDate?: string | null;
    notes?: string | null;
    /** Left out: the order's. */
    shippingMethod?: string | null;
    incoterm?: Incoterm | null;
    carrier?: string | null;
    trackingNumber?: string | null;
    lines: readonly ShipmentLineInput[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ documentId: string; number: string }> {
  const { workspaceId, userId } = call;
  if (call.lines.length === 0) bad("lines: say what is shipped");
  const postStock = await isInventoryAppOn(workspaceId);
  const { result } = await onOrder(
    call,
    "order_ship",
    async (order, lines, context) => {
      const { tx } = context;
      await assertAllowed(tx, "ship", order, lines);
      const customer = await loadCustomer(tx, workspaceId, order.customerId);
      const siteId = call.siteId ?? order.siteId;
      if (postStock && !siteId) bad("siteId: say which site it ships from");
      const byId = new Map(lines.map((line) => [line.id, line]));
      const items = await loadStockItems(
        tx,
        workspaceId,
        lines.flatMap((line) => line.itemId ?? []),
      );

      const problems: PostingProblem[] = customerProblems(customer, "commit");
      // What a supplier still ships straight to the customer.
      const dropShipping = await dropShipOutstanding(
        tx,
        call.lines.map((entry) => entry.lineId),
      );
      const leaving = new Map<string, string>();
      const posted = [];
      for (const [index, entry] of call.lines.entries()) {
        const line = byId.get(entry.lineId);
        if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
        const item = line.itemId ? items.get(line.itemId) : undefined;
        const label = item ? stockItemLabel(item) : line.description;
        if (line.kind === "charge") {
          bad(`lines.${index}: ${label} is a charge, which never ships`);
        }
        const quantity = checkedDecimal(
          entry.quantity,
          `lines.${index}.quantity`,
          { aboveZero: true },
        );
        if (item) assertQuantityFitsItem(quantity, item);
        if (line.closedShortAt && !leaving.has(line.id)) {
          problems.push({
            code: "line_closed_short",
            severity: "block",
            message: `${label}: this line was closed short. Open it again to ship more.`,
            values: { line: label },
            target: { type: ORDER_LINE_TARGET, id: line.id },
          });
        }
        leaving.set(line.id, addDecimal(leaving.get(line.id) ?? "0", quantity));
        posted.push({
          itemId: item?.id ?? null,
          description: line.description,
          quantity,
          binId: entry.binId ?? null,
          sourceLineId: line.id,
          note: entry.note?.trim() || null,
          ...(item && entry.lots ? { lots: entry.lots } : {}),
          // Two entries of one line are counted together there.
          limit: {
            ordered: line.quantity,
            alreadyPosted: addDecimal(
              line.shippedQuantity,
              dropShipping.get(line.id) ?? "0",
            ),
          },
        });
      }

      const postingDate =
        call.postingDate ?? (await workspaceToday(workspaceId, tx));
      const shipment = await postSourceDocument(context, {
        workspaceId,
        userId,
        kind: "shipment",
        siteId,
        postingDate,
        source: { type: SALES_ORDER_RECORD_TYPE, id: order.id },
        partnerName: customer.name,
        reference: order.customerPo,
        notes: call.notes?.trim() || null,
        // The order's shipping terms unless this shipment says otherwise.
        shippingMethod:
          call.shippingMethod === undefined
            ? order.shippingMethod
            : call.shippingMethod?.trim() || null,
        incoterm: call.incoterm === undefined ? order.incoterm : call.incoterm,
        carrier:
          call.carrier === undefined
            ? order.carrier
            : call.carrier?.trim() || null,
        trackingNumber: call.trackingNumber?.trim() || null,
        lines: posted,
        postStock,
        problems,
        acknowledgedWarnings: call.acknowledgedWarnings,
      });

      const now = new Date();
      for (const [lineId, quantity] of leaving) {
        const line = byId.get(lineId);
        if (!line) continue;
        await tx
          .update(salesOrderLineTable)
          .set({
            shippedQuantity: addDecimal(line.shippedQuantity, quantity),
            updatedAt: now,
          })
          .where(eq(salesOrderLineTable.id, lineId));
      }
      const { order: saved } = await saveOrder(tx, order, {
        updatedBy: userId,
      });
      // Serial numbers become the customer's units when Service is on.
      await unitsFromShipment(context, {
        workspaceId,
        userId,
        customerId: order.customerId,
        customerSiteId: order.shipToId,
        shippedOn: postingDate,
        documentId: shipment.documentId,
        lines: shipment.lines.flatMap((line) =>
          line.itemId
            ? [
                {
                  orderLineId: line.sourceLineId,
                  itemId: line.itemId,
                  lotIds: line.lots.map((lot) => lot.lotId),
                },
              ]
            : [],
        ),
      });

      await orderHistory(tx, order, "shipped", userId, {
        shipment: shipment.number,
        lines: leaving.size,
      });
      announceOrder(context, saved);
      publishStatusChange(context, order, saved, userId);
      return { documentId: shipment.documentId, number: shipment.number };
    },
  );
  return result;
}

registerDocumentSource(SALES_ORDER_RECORD_TYPE, {
  read: { sales_order: ["read"] },
  // A void or a correction of a shipment: what it took comes off the order
  // again. Runs before the stock moves back, with the document locked; the
  // order is locked here, so this and a new shipment take turns. A line closed
  // short stays closed, and a closed order stays closed.
  async onReversed(context, input) {
    const { tx } = context;
    const order = await lockOrderRow(tx, input.workspaceId, input.sourceId);
    if (!order) return;
    const lines = new Map(
      (await loadOrderLines(tx, order.id)).map((line) => [line.id, line]),
    );
    const back = new Map<string, string>();
    for (const entry of input.lines) {
      if (!lines.has(entry.sourceLineId)) continue;
      back.set(
        entry.sourceLineId,
        addDecimal(back.get(entry.sourceLineId) ?? "0", entry.quantity),
      );
    }
    for (const [lineId, quantity] of back) {
      const line = lines.get(lineId);
      if (!line) continue;
      const left = addDecimal(line.shippedQuantity, `-${quantity}`);
      if (compareDecimal(left, "0") < 0) {
        throw new Error(`Order line ${lineId} would be shipped below zero`);
      }
      await tx
        .update(salesOrderLineTable)
        .set({ shippedQuantity: left, updatedAt: new Date() })
        .where(eq(salesOrderLineTable.id, lineId));
    }
    // Every serial of these lines; a void names every line of the shipment.
    await unshipUnits(context, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      documentId: input.documentId,
      lotIds: input.lines.flatMap((line) => line.lots.map((lot) => lot.lotId)),
    });
    const { order: saved } = await saveOrder(tx, order, {
      updatedBy: input.userId,
    });
    await orderHistory(tx, order, "shipment_taken_back", input.userId, {
      lines: back.size,
    });
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, input.userId);
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({ id: salesOrderTable.id, number: salesOrderTable.number })
      .from(salesOrderTable)
      .where(
        and(
          eq(salesOrderTable.workspaceId, workspaceId),
          inArray(salesOrderTable.id, sourceIds),
        ),
      );
    return new Map(
      rows.map(({ id, number }) => [id, { number, projectId: null }]),
    );
  },
});
