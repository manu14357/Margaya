import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  fitsQuantityColumn,
  isDecimalString,
  multiplyDecimal,
  roundDecimal,
  scaleByFactors,
} from "@margaya/apps";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { exchangeRateOn } from "../costing/exchange";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  supplierTable,
  unitTable,
} from "../database/schema";
import { recordReceiptPrices } from "../finance/bills/receipt-prices";
import {
  type Executor,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import {
  postSourceDocument,
  registerDocumentSource,
} from "../inventory-document/post-source";
import {
  companyCurrency,
  recordPurchaseCost,
  takeBackReceiptCost,
} from "../item-cost/service";
import type { LotQuantity } from "../lot/service";
import {
  receiveOutsideWork,
  recountOutsideWork,
} from "../outside-work/service";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { inItemOrder, recordSupplierPrice } from "../supplier/lookup";
import { assertQuantityFitsUnit } from "../unit/service";
import { lockOrder, type PostingProblem } from "../utils/posting";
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
  loadPurchasingRules,
  lockPurchaseOrder,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { bad, inItemUnit } from "./lines";
import {
  outstandingQuantity,
  overReceiptProblem,
  toPurchaseQuantity,
} from "./status";
import { LINE_NOT_FOUND } from "./types";

// Receiving goods. The order keeps no receipt of its own: it posts an
// inventory receipt in one transaction with its
// own counters. The order's row is locked first, so two people receiving at
// once take turns and the second sees what the first booked.
//
// Quantities are typed in the purchase unit and posted in the item's own. A
// third of a box has no exact number, so "the rest" and "what is left after a
// correction" are worked out from the pieces the receipts booked.

export type ReceiptLineInput = {
  lineId: string;
  /** In the line's purchase unit. */
  quantity: string;
  /** Left out: the item's usual bin at the site. */
  binId?: string | null;
  note?: string | null;
  /** Batch and serial items, in the item's own unit. */
  lots?: readonly LotQuantity[];
};

function checkedQuantity(value: string): string {
  if (
    !isDecimalString(value) ||
    !fitsQuantityColumn(value) ||
    compareDecimal(value, "0") <= 0 ||
    compareDecimal(roundDecimal(value), value, 12) !== 0
  ) {
    bad("quantity: a number above zero, with at most 6 decimal places");
  }
  return roundDecimal(value);
}

async function unitCodes(lines: readonly OrderLineRow[]) {
  const ids = [...new Set(lines.flatMap((line) => line.unitId ?? []))];
  const rows = ids.length
    ? await db
        .select({
          id: unitTable.id,
          code: unitTable.code,
          decimals: unitTable.decimals,
        })
        .from(unitTable)
        .where(inArray(unitTable.id, ids))
    : [];
  return new Map(rows.map((row) => [row.id, row]));
}

const orderedPieces = (line: OrderLineRow) =>
  multiplyDecimal(line.quantity, line.conversionFactor);

/** What each line's standing receipts booked, in the item's own unit. */
async function receivedPieces(
  executor: Executor,
  order: OrderRow,
): Promise<Map<string, string>> {
  const rows = await executor
    .select({
      lineId: inventoryDocumentLineTable.sourceLineId,
      pieces: sql<string>`sum(coalesce(${inventoryDocumentLineTable.correctedQuantity}, ${inventoryDocumentLineTable.quantity}))::text`,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.sourceType, PURCHASE_ORDER_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, order.id),
        eq(inventoryDocumentTable.kind, "receipt"),
        ne(inventoryDocumentTable.status, "voided"),
      ),
    )
    .groupBy(inventoryDocumentLineTable.sourceLineId);
  return new Map(
    rows.flatMap((row) => (row.lineId ? [[row.lineId, row.pieces]] : [])),
  );
}

/**
 * What each item cost on these lines, in its own unit: two lines of one item
 * at two prices count by their quantities. Lines without a price say nothing
 * about the cost. In the order items are locked in, so two receipts of the
 * same items never wait on each other.
 */
function itemCosts(
  lines: ReadonlyMap<string, OrderLineRow>,
  pieces: readonly { lineId: string; quantity: string }[],
): { itemId: string; quantity: string; unitCost: string }[] {
  const totals = new Map<string, { quantity: string; value: string }>();
  for (const { lineId, quantity } of pieces) {
    const line = lines.get(lineId);
    if (!line?.itemId || compareDecimal(line.unitPrice, "0") <= 0) continue;
    const total = totals.get(line.itemId) ?? { quantity: "0", value: "0" };
    totals.set(line.itemId, {
      quantity: addDecimal(total.quantity, quantity),
      value: addDecimal(
        total.value,
        scaleByFactors(
          quantity,
          [
            { factor: line.unitPrice },
            { factor: line.conversionFactor, invert: true },
          ],
          12,
        ),
        12,
      ),
    });
  }
  return lockOrder(totals.keys()).flatMap((itemId) => {
    const total = totals.get(itemId);
    return total && compareDecimal(total.quantity, "0") > 0
      ? [
          {
            itemId,
            quantity: total.quantity,
            unitCost: divideDecimal(total.value, total.quantity),
          },
        ]
      : [];
  });
}

/**
 * Books what arrived, all or in part. Refused with every problem at once:
 * more than ordered plus the tolerance always blocks, within it the
 * workspace's setting decides. The same idempotency key answers with the
 * first receipt and books nothing.
 */
export async function receiveOrder(
  call: OrderCall & {
    siteId: string;
    /** YYYY-MM-DD; the workspace's today when left out. */
    postingDate?: string | null;
    /** The supplier's packing slip. */
    reference?: string | null;
    notes?: string | null;
    carrier?: string | null;
    trackingNumber?: string | null;
    lines: readonly ReceiptLineInput[];
    acknowledgedWarnings?: readonly string[];
    /**
     * Also keep the received lines' prices in the supplier's price
     * list. Off unless asked; the route checks the rights for it.
     */
    savePrices?: boolean;
  },
): Promise<{ documentId: string; number: string }> {
  const { workspaceId, userId } = call;
  if (call.lines.length === 0) bad("lines: say what arrived");
  const postStock = await isInventoryAppOn(workspaceId);
  const { result } = await onOrder(
    call,
    "order_receive",
    async (order, lines, context) => {
      const { tx } = context;
      assertAllowed("receive", order, lines);
      const byId = new Map(lines.map((line) => [line.id, line]));
      const items = await loadStockItems(
        tx,
        workspaceId,
        lines.flatMap((line) => line.itemId ?? []),
      );
      const units = await unitCodes(lines);
      const rules = await loadPurchasingRules(tx, workspaceId);

      const booked = await receivedPieces(tx, order);

      const arriving = new Map<string, string>();
      const posted = [];
      for (const entry of call.lines) {
        const line = byId.get(entry.lineId);
        if (!line) throw new HTTPException(404, { message: LINE_NOT_FOUND });
        // It goes straight to the customer; drop-ship/service.ts books it.
        if (line.dropShipSalesOrderLineId) {
          bad(
            `${line.description}: the supplier ships this line to the customer. Use "Record drop shipment".`,
          );
        }
        const quantity = checkedQuantity(entry.quantity);
        const total = addDecimal(arriving.get(line.id) ?? "0", quantity);
        arriving.set(line.id, total);
        const item = line.itemId ? items.get(line.itemId) : undefined;
        const unit = line.unitId ? units.get(line.unitId) : undefined;
        if (!item && unit) assertQuantityFitsUnit(quantity, unit);
        const before = booked.get(line.id) ?? "0";
        const isTheRest =
          compareDecimal(total, outstandingQuantity(line)) === 0;
        const pieces = !item
          ? quantity
          : isTheRest
            ? addDecimal(orderedPieces(line), `-${before}`)
            : await inItemUnit(tx, workspaceId, item, line, quantity);
        booked.set(line.id, addDecimal(before, pieces));
        posted.push({
          itemId: item?.id ?? null,
          description: line.description,
          quantity: pieces,
          binId: entry.binId ?? null,
          sourceLineId: line.id,
          note: entry.note ?? null,
          ...(item && entry.lots ? { lots: entry.lots } : {}),
        });
      }

      const problems: PostingProblem[] = [];
      for (const [lineId, receiving] of arriving) {
        const line = byId.get(lineId);
        if (!line) continue;
        const item = line.itemId ? items.get(line.itemId) : undefined;
        const label = item ? stockItemLabel(item) : line.description;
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
          unit: line.unitId ? (units.get(line.unitId)?.code ?? "") : "",
          ordered: line.quantity,
          alreadyReceived: line.receivedQuantity,
          receiving,
          tolerancePct: rules.overReceiptTolerancePct,
          withinTolerance: rules.overReceiptWithinTolerance,
        });
        if (problem) problems.push(problem);
      }

      const [supplier] = await tx
        .select({ name: supplierTable.name })
        .from(supplierTable)
        .where(eq(supplierTable.id, order.supplierId));
      const postingDate =
        call.postingDate ?? (await workspaceToday(workspaceId, tx));
      const receipt = await postSourceDocument(context, {
        workspaceId,
        userId,
        kind: "receipt",
        siteId: call.siteId,
        postingDate,
        source: { type: PURCHASE_ORDER_RECORD_TYPE, id: order.id },
        partnerName: supplier?.name ?? null,
        reference: call.reference?.trim() || null,
        notes: call.notes?.trim() || null,
        carrier: call.carrier?.trim() || null,
        trackingNumber: call.trackingNumber?.trim() || null,
        lines: posted,
        postStock,
        problems,
        acknowledgedWarnings: call.acknowledgedWarnings,
      });
      await recordReceiptPrices(tx, {
        workspaceId,
        documentId: receipt.documentId,
        currency: order.currency,
      });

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
      // Work sent to the supplier comes back to its order, with its cost.
      await receiveOutsideWork(context, {
        workspaceId,
        userId,
        lineIds: [...arriving.keys()],
        documentId: receipt.documentId,
      });
      const { order: saved } = await saveOrder(tx, order, {
        updatedBy: userId,
      });

      // A price in another currency counts at the rate of the posting day;
      // without a rate the item's cost stays as it is.
      const company = await companyCurrency(tx, workspaceId);
      const rate = await exchangeRateOn(tx, {
        workspaceId,
        from: order.currency,
        to: company,
        date: postingDate,
      });
      for (const cost of itemCosts(
        byId,
        posted.map((line) => ({
          lineId: line.sourceLineId,
          quantity: line.quantity,
        })),
      )) {
        await recordPurchaseCost(context, {
          workspaceId,
          userId,
          itemId: cost.itemId,
          unitCost: rate
            ? roundDecimal(multiplyDecimal(cost.unitCost, rate, 12))
            : cost.unitCost,
          currency: rate ? company : order.currency,
          sourceId: order.id,
          receiptKey: receipt.documentId,
          stocked: postStock ? cost.quantity : null,
        });
      }

      await orderHistory(tx, order, "received", userId, {
        receipt: receipt.number,
        lines: arriving.size,
      });
      if (call.savePrices) {
        const priced = [...arriving.keys()].flatMap((lineId) => {
          const line = byId.get(lineId);
          return line?.itemId && compareDecimal(line.unitPrice, "0") > 0
            ? [line]
            : [];
        });
        for (const line of inItemOrder(priced)) {
          await recordSupplierPrice(context, {
            workspaceId,
            userId,
            supplierId: order.supplierId,
            itemId: line.itemId ?? "",
            quantity: roundDecimal(line.quantity),
            unitPrice: roundDecimal(line.unitPrice),
            currency: order.currency,
            source: "order",
            sourceId: order.id,
            purchaseUnitId: line.unitId,
            conversionFactor: line.conversionFactor,
            supplierPartNumber: line.supplierPartNumber,
          });
        }
        if (priced.length > 0) {
          await orderHistory(tx, order, "prices_saved", userId, {
            lines: priced.length,
          });
        }
      }
      announceOrder(context, saved);
      publishStatusChange(context, order, saved, userId);
      return receipt;
    },
  );
  return result;
}

registerDocumentSource(PURCHASE_ORDER_RECORD_TYPE, {
  read: { purchase_order: ["read"] },
  // A void or a correction of a receipt: what it booked comes off the order,
  // counted again from the receipts that stand, so no rounding is left over.
  // Runs before the stock moves back, with the document locked; the order is
  // locked here, so this and a new receipt of the order take turns. A line
  // closed short stays closed, and a closed order stays closed.
  async onReversed(context, input) {
    const { tx } = context;
    const order = await lockPurchaseOrder(
      tx,
      input.workspaceId,
      input.sourceId,
    );
    if (!order) return;
    const lines = new Map(
      (await loadOrderLines(tx, order.id)).map((line) => [line.id, line]),
    );
    // The document still says what it booked; that is taken off here.
    const left = await receivedPieces(tx, order);
    const touched = new Set<OrderLineRow>();
    for (const entry of input.lines) {
      const line = lines.get(entry.sourceLineId);
      if (!line) continue;
      left.set(
        line.id,
        addDecimal(left.get(line.id) ?? "0", `-${entry.quantity}`),
      );
      touched.add(line);
    }
    for (const line of touched) {
      const pieces = left.get(line.id) ?? "0";
      await tx
        .update(purchaseOrderLineTable)
        .set({
          receivedQuantity:
            compareDecimal(pieces, orderedPieces(line)) === 0
              ? line.quantity
              : toPurchaseQuantity(pieces, line.conversionFactor),
          updatedAt: new Date(),
        })
        .where(eq(purchaseOrderLineTable.id, line.id));
    }
    await recountOutsideWork(context, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      lineIds: [...touched].map((line) => line.id),
      reversed: input.lines,
    });
    const { order: saved } = await saveOrder(tx, order, {
      updatedBy: input.userId,
    });
    const [document] = await tx
      .select({ stockPosted: inventoryDocumentTable.stockPosted })
      .from(inventoryDocumentTable)
      .where(eq(inventoryDocumentTable.id, input.documentId));
    for (const cost of itemCosts(
      lines,
      input.lines.map((line) => ({
        lineId: line.sourceLineId,
        quantity: line.quantity,
      })),
    )) {
      await takeBackReceiptCost(context, {
        workspaceId: input.workspaceId,
        userId: input.userId,
        itemId: cost.itemId,
        unitCost: cost.unitCost,
        currency: order.currency,
        source: "purchase",
        sourceId: order.id,
        receiptKey: input.documentId,
        stocked: document?.stockPosted ? cost.quantity : null,
      });
    }
    await orderHistory(tx, order, "receipt_taken_back", input.userId, {
      lines: touched.size,
    });
    announceOrder(context, saved);
    publishStatusChange(context, order, saved, input.userId);
  },
  async label(workspaceId, sourceIds) {
    if (sourceIds.length === 0) return new Map();
    const rows = await db
      .select({
        id: purchaseOrderTable.id,
        number: purchaseOrderTable.number,
        projectId: purchaseOrderTable.projectId,
      })
      .from(purchaseOrderTable)
      .where(
        and(
          eq(purchaseOrderTable.workspaceId, workspaceId),
          inArray(purchaseOrderTable.id, sourceIds),
        ),
      );
    return new Map(rows.map(({ id, ...label }) => [id, label]));
  },
});
