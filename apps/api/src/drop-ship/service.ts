import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { configurationsOf } from "../configurator/uses";
import { customerProblems, loadCustomer } from "../customer/service";
import db from "../database";
import {
  inventoryDocumentTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  salesOrderLineTable,
  salesOrderTable,
  supplierTable,
} from "../database/schema";
import {
  type Executor,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import { postSourceDocument } from "../inventory-document/post-source";
import {
  assertAllowed as assertPurchaseAllowed,
  onOrder as onPurchaseOrder,
  publishStatusChange as publishPurchaseStatus,
} from "../purchase-order/action";
import {
  announceOrder as announcePurchaseOrder,
  loadPurchasingRules,
  orderHistory as purchaseHistory,
  saveOrder as savePurchaseOrder,
} from "../purchase-order/core";
import { createPurchaseOrder } from "../purchase-order/create";
import { overReceiptProblem } from "../purchase-order/status";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { SALES_ORDER_RECORD_TYPE } from "../sales/types";
import {
  assertAllowed as assertSalesAllowed,
  onOrder as onSalesOrder,
  publishStatusChange as publishSalesStatus,
} from "../sales-order/action";
import {
  announceOrder as announceSalesOrder,
  loadOrderLines as loadSalesLines,
  lockOrderRow as lockSalesOrder,
  orderHistory as salesHistory,
  saveOrder as saveSalesOrder,
} from "../sales-order/core";
import { postalLines } from "../sales-quote/snapshot";
import { assertQuantityFitsItem } from "../unit/service";
import type { PostingProblem } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";

// Drop shipment: a sales order line the supplier ships straight to the
// customer. "Ship from supplier" drafts a purchase order (through
// Purchasing's own create function) whose lines point at the sales order
// lines and whose ship-to is the customer's address. Recording that the
// supplier shipped books, in one transaction, the purchase order's receipt
// and the sales order's shipment: two stock documents linked to each other,
// so voiding either voids both.
//
// The goods never pass through our bins, so neither document writes stock
// (postStock false, the path orders already use while Inventory is off):
// balances and the item's average cost stay as they are, with Inventory on
// or off. Batch and serial items are refused: nobody here can say which
// lots went.

const LIVE_ORDER = ["cancelled", "closed"] as const;

export type DropShipLine = {
  salesLineId: string;
  /** Quantity the supplier still has to ship, in the item's own unit. */
  outstanding: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  /** The purchase order's project, which may be hidden from the reader. */
  projectId: string | null;
};

/**
 * Per sales order line, what live drop-ship purchase lines still have to
 * ship. Cancelled and closed orders and lines closed short count nothing.
 */
export async function dropShipOutstanding(
  executor: Executor,
  salesLineIds: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (salesLineIds.length === 0) return out;
  const lines = purchaseOrderLineTable;
  const rows = await executor
    .select({
      salesLineId: lines.dropShipSalesOrderLineId,
      left: sql<string>`sum(greatest(${lines.quantity} - ${lines.receivedQuantity}, 0) * ${lines.conversionFactor})::text`,
    })
    .from(lines)
    .innerJoin(purchaseOrderTable, eq(purchaseOrderTable.id, lines.orderId))
    .where(
      and(
        inArray(lines.dropShipSalesOrderLineId, [...salesLineIds]),
        notInArray(purchaseOrderTable.status, [...LIVE_ORDER]),
        isNull(lines.shortClosedAt),
      ),
    )
    .groupBy(lines.dropShipSalesOrderLineId);
  for (const row of rows) {
    if (row.salesLineId && compareDecimal(row.left, "0") > 0) {
      out.set(row.salesLineId, roundDecimal(row.left));
    }
  }
  return out;
}

/** The drop-ship purchase lines of a sales order, for its page. */
export async function salesOrderDropShips(
  workspaceId: string,
  salesOrderId: string,
): Promise<DropShipLine[]> {
  const lines = purchaseOrderLineTable;
  const rows = await db
    .select({
      salesLineId: lines.dropShipSalesOrderLineId,
      quantity: lines.quantity,
      received: lines.receivedQuantity,
      factor: lines.conversionFactor,
      shortClosedAt: lines.shortClosedAt,
      orderId: purchaseOrderTable.id,
      projectId: purchaseOrderTable.projectId,
      orderNumber: purchaseOrderTable.number,
      orderStatus: purchaseOrderTable.status,
    })
    .from(lines)
    .innerJoin(purchaseOrderTable, eq(purchaseOrderTable.id, lines.orderId))
    .innerJoin(
      salesOrderLineTable,
      eq(salesOrderLineTable.id, lines.dropShipSalesOrderLineId),
    )
    .where(
      and(
        eq(lines.workspaceId, workspaceId),
        eq(salesOrderLineTable.orderId, salesOrderId),
      ),
    )
    .orderBy(asc(purchaseOrderTable.number), asc(lines.position));
  return rows.flatMap((row) =>
    row.salesLineId
      ? [
          {
            salesLineId: row.salesLineId,
            orderId: row.orderId,
            projectId: row.projectId,
            orderNumber: row.orderNumber,
            orderStatus: row.orderStatus,
            outstanding:
              row.shortClosedAt ||
              (LIVE_ORDER as readonly string[]).includes(row.orderStatus)
                ? "0"
                : roundDecimal(
                    multiplyDecimal(
                      addDecimal(row.quantity, `-${row.received}`),
                      row.factor,
                    ),
                  ),
          },
        ]
      : [],
  );
}

/** The sales order lines a purchase order ships straight to the customer. */
export async function purchaseOrderDropShips(
  workspaceId: string,
  purchaseOrderId: string,
) {
  const rows = await db
    .select({
      lineId: purchaseOrderLineTable.id,
      salesLineId: salesOrderLineTable.id,
      salesOrderId: salesOrderTable.id,
      salesOrderNumber: salesOrderTable.number,
      customerId: salesOrderTable.customerId,
    })
    .from(purchaseOrderLineTable)
    .innerJoin(
      salesOrderLineTable,
      eq(
        salesOrderLineTable.id,
        purchaseOrderLineTable.dropShipSalesOrderLineId,
      ),
    )
    .innerJoin(
      salesOrderTable,
      eq(salesOrderTable.id, salesOrderLineTable.orderId),
    )
    .where(
      and(
        eq(purchaseOrderLineTable.workspaceId, workspaceId),
        eq(purchaseOrderLineTable.orderId, purchaseOrderId),
      ),
    )
    .orderBy(asc(purchaseOrderLineTable.position));
  return rows;
}

const bad = (message: string): never => {
  throw new HTTPException(400, { message });
};

function checkedQuantity(value: string, field: string): string {
  const quantity = roundDecimal(value);
  if (compareDecimal(quantity, "0") <= 0) bad(`${field}: a number above zero`);
  return quantity;
}

/**
 * "Ship from supplier": drafts one purchase order to the supplier for the
 * lines chosen, shipping to the order's ship-to address. A line takes at most
 * what is not shipped and not on another drop shipment yet.
 */
export async function createDropShip(call: {
  workspaceId: string;
  userId: string;
  orderId: string;
  supplierId: string;
  idempotencyKey?: string | null;
  lines: readonly { lineId: string; quantity?: string | null }[];
}): Promise<{ purchaseOrderId: string; number: string }> {
  const { workspaceId, userId } = call;
  if (call.lines.length === 0) bad("lines: choose the lines to ship");
  const { result } = await onSalesOrder(
    call,
    "order_drop_ship",
    async (order, lines, context) => {
      const { tx } = context;
      await assertSalesAllowed(tx, "ship", order, lines);
      const customer = await loadCustomer(tx, workspaceId, order.customerId);
      const byId = new Map(lines.map((line) => [line.id, line]));
      const items = await loadStockItems(
        tx,
        workspaceId,
        lines.flatMap((line) => line.itemId ?? []),
      );
      const outstanding = await dropShipOutstanding(
        tx,
        call.lines.map((entry) => entry.lineId),
      );
      // The purchase order would ask the supplier for the plain item.
      const configurations = await configurationsOf(
        tx,
        "sales_order_line",
        call.lines.map((entry) => entry.lineId),
      );
      const seen = new Set<string>();
      const wanted = call.lines.map((entry, index) => {
        const line = byId.get(entry.lineId);
        if (!line) throw new HTTPException(404, { message: "Line not found" });
        if (seen.has(line.id)) bad(`lines.${index}: the line is there twice`);
        seen.add(line.id);
        const item = line.itemId ? items.get(line.itemId) : undefined;
        if (line.kind === "charge" || !item) {
          bad(`lines.${index}: only item lines ship from a supplier`);
        }
        if (!item) throw new Error("unreachable");
        if (configurations.has(line.id)) {
          throw new HTTPException(422, {
            message: `${stockItemLabel(item)} was sold with chosen options, so a supplier can't ship it. Make it from the order line.`,
          });
        }
        if (item.tracking === "batch" || item.tracking === "serial") {
          bad(
            `lines.${index}: ${stockItemLabel(item)} has batches or serial numbers, so it ships from stock`,
          );
        }
        if (line.closedShortAt)
          bad(`lines.${index}: the line was closed short`);
        const left = addDecimal(
          addDecimal(line.quantity, `-${line.shippedQuantity}`),
          `-${outstanding.get(line.id) ?? "0"}`,
        );
        const quantity = entry.quantity
          ? checkedQuantity(entry.quantity, `lines.${index}.quantity`)
          : left;
        if (entry.quantity) assertQuantityFitsItem(quantity, item);
        if (
          compareDecimal(left, "0") <= 0 ||
          compareDecimal(quantity, left) > 0
        ) {
          throw new HTTPException(422, {
            message: `${stockItemLabel(item)}: only ${roundDecimal(left)} is left to ship`,
          });
        }
        return { line, item, quantity };
      });

      const shipTo = [customer.name, ...postalLines(order.shipTo)]
        .filter((part, index, all) => all.indexOf(part) === index)
        .join("\n");
      const created = await createPurchaseOrder(context, {
        workspaceId,
        userId,
        supplierId: call.supplierId,
        shipToSiteId: null,
        shipToText: shipTo || customer.name,
        requiredDate: order.promisedDate,
        lines: wanted.map(({ line, item, quantity }) => ({
          kind: "item" as const,
          itemId: item.id,
          quantity,
          unitId: item.unitId,
          conversionFactor: "1",
          requiredDate: line.promisedDate ?? order.promisedDate,
        })),
      });
      const poLines = await tx
        .select({
          id: purchaseOrderLineTable.id,
          position: purchaseOrderLineTable.position,
        })
        .from(purchaseOrderLineTable)
        .where(eq(purchaseOrderLineTable.orderId, created.id))
        .orderBy(asc(purchaseOrderLineTable.position));
      for (const [index, poLine] of poLines.entries()) {
        const target = wanted[index];
        if (!target) continue;
        await tx
          .update(purchaseOrderLineTable)
          .set({ dropShipSalesOrderLineId: target.line.id })
          .where(eq(purchaseOrderLineTable.id, poLine.id));
      }
      await salesHistory(tx, order, "drop_ship_ordered", userId, {
        purchaseOrder: created.number,
        lines: wanted.length,
      });
      announceSalesOrder(context, order);
      return { purchaseOrderId: created.id, number: created.number };
    },
  );
  return result;
}

/**
 * The supplier shipped to the customer: books the purchase order's receipt
 * and the sales order's shipment together. Quantities in the purchase unit.
 */
export async function receiveDropShip(call: {
  workspaceId: string;
  userId: string;
  orderId: string;
  postingDate?: string | null;
  reference?: string | null;
  carrier?: string | null;
  trackingNumber?: string | null;
  notes?: string | null;
  idempotencyKey?: string | null;
  acknowledgedWarnings?: readonly string[];
  lines: readonly { lineId: string; quantity: string }[];
}): Promise<{
  receipt: { documentId: string; number: string };
  shipments: { documentId: string; number: string }[];
}> {
  const { workspaceId, userId } = call;
  if (call.lines.length === 0) bad("lines: say what the supplier shipped");
  const { result } = await onPurchaseOrder(
    call,
    "order_drop_ship_receive",
    async (order, lines, context) => {
      const { tx } = context;
      assertPurchaseAllowed("receive", order, lines);
      const byId = new Map(lines.map((line) => [line.id, line]));
      const rules = await loadPurchasingRules(tx, workspaceId);
      const items = await loadStockItems(
        tx,
        workspaceId,
        lines.flatMap((line) => line.itemId ?? []),
      );
      const problems: PostingProblem[] = [];
      const arriving = new Map<string, string>();
      for (const [index, entry] of call.lines.entries()) {
        const line = byId.get(entry.lineId);
        if (!line) throw new HTTPException(404, { message: "Line not found" });
        if (!line.dropShipSalesOrderLineId) {
          bad(`lines.${index}: this line is not a drop shipment`);
        }
        const quantity = checkedQuantity(
          entry.quantity,
          `lines.${index}.quantity`,
        );
        arriving.set(
          line.id,
          addDecimal(arriving.get(line.id) ?? "0", quantity),
        );
      }
      for (const [lineId, receiving] of arriving) {
        const line = byId.get(lineId);
        if (!line) continue;
        const item = line.itemId ? items.get(line.itemId) : undefined;
        const label = item ? stockItemLabel(item) : line.description;
        if (item) {
          assertQuantityFitsItem(
            roundDecimal(multiplyDecimal(receiving, line.conversionFactor)),
            item,
          );
        }
        if (line.shortClosedAt) {
          problems.push({
            code: "line_closed_short",
            severity: "block",
            message: `${label}: this line was closed short. Open it again to receive more.`,
            values: { line: label },
            target: { type: "purchase_order_line", id: line.id },
          });
          continue;
        }
        const problem = overReceiptProblem({
          lineId,
          label,
          unit: item?.unitCode ?? "",
          ordered: line.quantity,
          alreadyReceived: line.receivedQuantity,
          receiving,
          tolerancePct: rules.overReceiptTolerancePct,
          withinTolerance: rules.overReceiptWithinTolerance,
        });
        if (problem) problems.push(problem);
      }

      // The sales orders, locked after the purchase order (always this way).
      const salesLineIds = [...arriving.keys()].flatMap(
        (id) => byId.get(id)?.dropShipSalesOrderLineId ?? [],
      );
      const salesRefs = await tx
        .select({
          id: salesOrderLineTable.id,
          orderId: salesOrderLineTable.orderId,
        })
        .from(salesOrderLineTable)
        .where(inArray(salesOrderLineTable.id, salesLineIds));
      const salesOrderIds = [...new Set(salesRefs.map((ref) => ref.orderId))];
      if (salesOrderIds.length !== 1) {
        // One drop shipment goes to one customer.
        throw new HTTPException(422, {
          message:
            "These lines belong to more than one sales order: record them one order at a time",
        });
      }
      const postingDate =
        call.postingDate ?? (await workspaceToday(workspaceId, tx));
      const [supplier] = await tx
        .select({ name: supplierTable.name })
        .from(supplierTable)
        .where(eq(supplierTable.id, order.supplierId));

      const receipt = await postSourceDocument(context, {
        workspaceId,
        userId,
        kind: "receipt",
        siteId: null,
        postingDate,
        source: { type: PURCHASE_ORDER_RECORD_TYPE, id: order.id },
        partnerName: supplier?.name ?? null,
        reference: call.reference?.trim() || null,
        notes: call.notes?.trim() || null,
        carrier: call.carrier?.trim() || null,
        trackingNumber: call.trackingNumber?.trim() || null,
        lines: [...arriving].map(([lineId, quantity]) => {
          const line = byId.get(lineId);
          if (!line) throw new Error("unreachable");
          return {
            itemId: line.itemId,
            description: line.description,
            quantity: roundDecimal(
              multiplyDecimal(quantity, line.conversionFactor),
            ),
            sourceLineId: line.id,
          };
        }),
        postStock: false,
        problems,
        acknowledgedWarnings: call.acknowledgedWarnings,
      });

      const shipments: { documentId: string; number: string }[] = [];
      for (const salesOrderId of salesOrderIds) {
        const salesOrder = await lockSalesOrder(tx, workspaceId, salesOrderId);
        if (!salesOrder)
          throw new HTTPException(404, { message: "Sales order not found" });
        const salesLines = await loadSalesLines(tx, salesOrder.id);
        await assertSalesAllowed(tx, "ship", salesOrder, salesLines);
        const customer = await loadCustomer(
          tx,
          workspaceId,
          salesOrder.customerId,
        );
        const salesById = new Map(salesLines.map((line) => [line.id, line]));
        const leaving = new Map<string, string>();
        const posted = [];
        for (const [lineId, quantity] of arriving) {
          const line = byId.get(lineId);
          const salesLine = line?.dropShipSalesOrderLineId
            ? salesById.get(line.dropShipSalesOrderLineId)
            : undefined;
          if (!line || !salesLine) continue;
          const pieces = roundDecimal(
            multiplyDecimal(quantity, line.conversionFactor),
          );
          const already = leaving.get(salesLine.id) ?? "0";
          leaving.set(salesLine.id, addDecimal(already, pieces));
          posted.push({
            itemId: salesLine.itemId,
            description: salesLine.description,
            quantity: pieces,
            sourceLineId: salesLine.id,
            limit: {
              ordered: salesLine.quantity,
              alreadyPosted: salesLine.shippedQuantity,
            },
          });
        }
        if (posted.length === 0) continue;
        const shipment = await postSourceDocument(context, {
          workspaceId,
          userId,
          kind: "shipment",
          siteId: null,
          postingDate,
          source: { type: SALES_ORDER_RECORD_TYPE, id: salesOrder.id },
          partnerName: customer.name,
          reference: salesOrder.customerPo,
          carrier: call.carrier?.trim() || null,
          trackingNumber: call.trackingNumber?.trim() || null,
          lines: posted,
          postStock: false,
          problems: customerProblems(customer, "commit"),
          acknowledgedWarnings: call.acknowledgedWarnings,
        });
        const now = new Date();
        for (const [salesLineId, quantity] of leaving) {
          const line = salesById.get(salesLineId);
          if (!line) continue;
          await tx
            .update(salesOrderLineTable)
            .set({
              shippedQuantity: addDecimal(line.shippedQuantity, quantity),
              updatedAt: now,
            })
            .where(eq(salesOrderLineTable.id, salesLineId));
        }
        const { order: savedSales } = await saveSalesOrder(tx, salesOrder, {
          updatedBy: userId,
        });
        await salesHistory(tx, salesOrder, "shipped", userId, {
          shipment: shipment.number,
          lines: leaving.size,
          dropShip: order.number,
        });
        announceSalesOrder(context, savedSales);
        publishSalesStatus(context, salesOrder, savedSales, userId);
        // Each half names the other, so a void takes both back.
        await tx
          .update(inventoryDocumentTable)
          .set({ linkedDocumentId: receipt.documentId })
          .where(eq(inventoryDocumentTable.id, shipment.documentId));
        shipments.push({
          documentId: shipment.documentId,
          number: shipment.number,
        });
      }
      const [firstShipment] = shipments;
      if (!firstShipment) throw new Error("The drop shipment was not booked");
      await tx
        .update(inventoryDocumentTable)
        .set({ linkedDocumentId: firstShipment.documentId })
        .where(eq(inventoryDocumentTable.id, receipt.documentId));

      const now = new Date();
      for (const [lineId, receiving] of arriving) {
        const line = byId.get(lineId);
        if (!line) continue;
        await tx
          .update(purchaseOrderLineTable)
          .set({
            receivedQuantity: addDecimal(line.receivedQuantity, receiving),
            lastReceivedAt: now,
            updatedAt: now,
          })
          .where(eq(purchaseOrderLineTable.id, lineId));
      }
      const { order: saved } = await savePurchaseOrder(tx, order, {
        updatedBy: userId,
      });
      await purchaseHistory(tx, order, "received", userId, {
        receipt: receipt.number,
        lines: arriving.size,
        dropShip: firstShipment.number,
      });
      announcePurchaseOrder(context, saved);
      publishPurchaseStatus(context, order, saved, userId);
      return {
        receipt: { documentId: receipt.documentId, number: receipt.number },
        shipments,
      };
    },
  );
  return result;
}
