import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  inventoryLocationTable,
  registerItemTable,
  workOrderMaterialTable,
  workOrderOperationTable,
} from "../database/schema";
import {
  type Executor,
  loadBins,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import { createDraftIn } from "../inventory-document/drafts";
import type { LineInput } from "../inventory-document/lines";
import { suggestLots } from "../lot/service";
import type { WorkOrderRow } from "../work-order/service";
import { remaining, smaller, takeFromBins } from "./allocation";
import {
  announceOrder,
  assertMovable,
  isTracked,
  loadMaterials,
  orderHistory,
  writesStock,
} from "./common";
import { onWorkOrder } from "./edit";
import { stockByBin } from "./stock";

// A picking list is a transfer draft that brings the material an order still
// needs to the line. It is not an issue: the material is used later, from
// the bin it was brought to.

/** The staging bin of each work center at a site, by code. */
async function lineBins(
  executor: Executor,
  order: WorkOrderRow,
): Promise<Map<string, string>> {
  if (!order.siteId) return new Map();
  const rows = await executor
    .select({
      workCenterId: inventoryLocationTable.workCenterId,
      binId: inventoryLocationTable.registerItemId,
    })
    .from(inventoryLocationTable)
    .innerJoin(
      registerItemTable,
      eq(registerItemTable.id, inventoryLocationTable.registerItemId),
    )
    .where(
      and(
        eq(inventoryLocationTable.workspaceId, order.workspaceId),
        eq(inventoryLocationTable.siteId, order.siteId),
        eq(inventoryLocationTable.active, true),
        eq(inventoryLocationTable.nettable, true),
        sql`${inventoryLocationTable.workCenterId} is not null`,
      ),
    )
    .orderBy(asc(registerItemTable.code));
  const bins = new Map<string, string>();
  for (const { workCenterId, binId } of rows) {
    if (workCenterId && !bins.has(workCenterId)) bins.set(workCenterId, binId);
  }
  return bins;
}

/**
 * What this order's open picking lists move already. `picked`: still in the
 * bin it is taken from, so a second list must not count on it.
 */
async function onTheWay(executor: Executor, order: WorkOrderRow) {
  const rows = await executor
    .select({
      itemId: inventoryDocumentLineTable.itemId,
      status: inventoryDocumentTable.status,
      fromBinId: inventoryDocumentLineTable.fromBinId,
      toBinId: inventoryDocumentLineTable.toBinId,
      quantity: sql<string>`sum(${inventoryDocumentLineTable.quantity})::text`,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.taskId, order.taskId),
        eq(inventoryDocumentTable.kind, "transfer"),
        inArray(inventoryDocumentTable.status, ["draft", "in_transit"]),
      ),
    )
    .groupBy(
      inventoryDocumentLineTable.itemId,
      inventoryDocumentTable.status,
      inventoryDocumentLineTable.fromBinId,
      inventoryDocumentLineTable.toBinId,
    );
  const coming = new Map<string, string>();
  const picked = new Map<string, string>();
  const add = (map: Map<string, string>, key: string, quantity: string) =>
    map.set(key, addDecimal(map.get(key) ?? "0", quantity));
  for (const row of rows) {
    add(coming, `${row.itemId}|${row.toBinId}`, row.quantity);
    if (row.status === "draft") {
      add(picked, `${row.itemId}|${row.fromBinId}`, row.quantity);
    }
  }
  return { coming, picked };
}

export type PickingResult = {
  documentId: string;
  number: string;
  /** Items there wasn't enough of; the list holds what there is. */
  short: { item: string }[];
};

/**
 * Makes the draft. Each material goes to `toBinId`, or to the staging bin of
 * the work center its operation runs at. What is there already, or on an
 * open picking list, is left out.
 */
export function createPickingList(call: {
  workspaceId: string;
  userId: string;
  orderId: string;
  toBinId?: string | null;
  /** Only this operation's material. */
  operationId?: string | null;
  idempotencyKey?: string | null;
}): Promise<PickingResult> {
  return onWorkOrder(call, "picking_list", async (order, context) => {
    const { tx } = context;
    assertMovable(order);
    if (!(await writesStock(order)) || !order.siteId) {
      throw new HTTPException(422, {
        message: "A picking list needs the Inventory app and a site",
      });
    }
    const { workspaceId, siteId } = order;
    if (call.toBinId) {
      const bin = (await loadBins(tx, workspaceId, [call.toBinId])).get(
        call.toBinId,
      );
      if (!bin || bin.siteId !== siteId || !bin.active) {
        throw new HTTPException(400, { message: "Stock location not found" });
      }
    }
    const operations = new Map(
      (
        await tx
          .select({
            id: workOrderOperationTable.id,
            workCenterId: workOrderOperationTable.workCenterId,
          })
          .from(workOrderOperationTable)
          .where(eq(workOrderOperationTable.workOrderId, order.id))
          .orderBy(asc(workOrderOperationTable.position))
      ).map((operation) => [operation.id, operation.workCenterId]),
    );
    const staging = await lineBins(tx, order);
    const anyBin = [...operations.values()]
      .map((id) => (id ? staging.get(id) : undefined))
      .find((binId) => binId !== undefined);
    const binFor = (operationId: string | null) => {
      if (call.toBinId) return call.toBinId;
      const workCenterId = operationId ? operations.get(operationId) : null;
      return (workCenterId ? staging.get(workCenterId) : undefined) ?? anyBin;
    };

    const materials = await loadMaterials(tx, order.id);
    const items = await loadStockItems(
      tx,
      workspaceId,
      materials.map((material) => material.itemId),
    );
    const stock = await stockByBin(tx, {
      workspaceId,
      siteId,
      itemIds: [...items.keys()],
    });
    const { coming, picked } = await onTheWay(tx, order);
    for (const [itemId, bins] of stock) {
      for (const bin of bins) {
        const key = `${itemId}|${bin.binId}`;
        const promised = smaller(bin.onHand, picked.get(key) ?? "0");
        bin.onHand = remaining(bin.onHand, promised);
        picked.set(key, remaining(picked.get(key) ?? "0", promised));
      }
    }
    const lines: LineInput[] = [];
    const short: PickingResult["short"] = [];
    const brought = new Map<string, string[]>();
    for (const material of materials) {
      if (call.operationId && material.operationId !== call.operationId) {
        continue;
      }
      const item = items.get(material.itemId);
      let needed = remaining(
        material.requiredQuantity,
        material.issuedQuantity,
      );
      if (!item || item.tracking === "none") continue;
      if (compareDecimal(needed, "0") === 0) continue;
      const toBinId = binFor(material.operationId);
      if (!toBinId) {
        throw new HTTPException(422, {
          message:
            "Choose the stock location at the line: no work center of this order has one.",
        });
      }
      const bins = stock.get(item.id) ?? [];
      // What waits at the line, and what is being brought, is used first.
      const atLine = bins.filter((bin) => bin.binId === toBinId);
      for (const bin of atLine) {
        const used = remaining(needed, remaining(needed, bin.onHand));
        bin.onHand = remaining(bin.onHand, used);
        needed = remaining(needed, used);
      }
      const key = `${item.id}|${toBinId}`;
      const onWay = coming.get(key) ?? "0";
      coming.set(key, remaining(onWay, needed));
      needed = remaining(needed, onWay);
      if (compareDecimal(needed, "0") === 0) continue;
      const base = { itemId: item.id, toBinId, note: material.note };
      let found = "0";
      if (isTracked(item)) {
        const lots = (
          await suggestLots(tx, {
            workspaceId,
            itemId: item.id,
            siteId,
            quantity: needed,
          })
        ).filter((lot) => lot.binId !== toBinId);
        for (const { binId, ...lot } of lots) {
          lines.push({
            ...base,
            fromBinId: binId,
            quantity: lot.quantity,
            lots: [lot],
          });
          found = addDecimal(found, lot.quantity);
        }
      } else {
        const others = bins.filter((bin) => bin.binId !== toBinId);
        const there = others.reduce(
          (sum, bin) => addDecimal(sum, bin.onHand),
          "0",
        );
        const picking = remaining(needed, remaining(needed, there));
        if (compareDecimal(picking, "0") > 0) {
          for (const part of takeFromBins(others, picking, null)) {
            lines.push({
              ...base,
              fromBinId: part.binId,
              quantity: part.quantity,
            });
          }
          found = picking;
        }
      }
      if (compareDecimal(needed, found) > 0) {
        short.push({ item: stockItemLabel(item) });
      }
      if (compareDecimal(found, "0") > 0) {
        brought.set(toBinId, [...(brought.get(toBinId) ?? []), material.id]);
      }
    }
    if (lines.length === 0) {
      throw new HTTPException(422, {
        message: short.length
          ? "There is nothing in stock to pick for this order."
          : "Everything this order needs is at the line already, or on a picking list.",
      });
    }
    const { document } = await createDraftIn(context, {
      workspaceId,
      userId: call.userId,
      kind: "transfer",
      siteId,
      purpose: "picking",
      taskId: order.taskId,
      lines,
    });
    // The material is taken from the line once it is there.
    for (const [binId, ids] of brought) {
      await tx
        .update(workOrderMaterialTable)
        .set({ binId, updatedAt: new Date() })
        .where(inArray(workOrderMaterialTable.id, ids));
    }
    await orderHistory(tx, order, "picking_list_created", call.userId, {
      document: document.number,
      lines: lines.length,
    });
    announceOrder(context, order);
    return { documentId: document.id, number: document.number, short };
  });
}
