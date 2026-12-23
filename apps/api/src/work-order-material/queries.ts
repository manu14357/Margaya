import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import {
  type InventoryDocumentKind,
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  itemTable,
  lotTable,
  registerItemTable,
  taskTable,
  unitTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
  workOrderUnitTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import type { WorkOrderRow } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import { remaining } from "./allocation";
import { writesStock } from "./common";
import { isDemand, materialCoverage, openDemand } from "./shortage";
import { orderMovements } from "./stock";
import { undoDeadline } from "./undo";

// What the order page's Materials and Finished goods sections read, and the
// open demand of released orders. No costs anywhere in here.

const MAX_DOCUMENTS = 200;

/** The order's stock documents of these kinds, newest first. */
async function orderDocuments(
  executor: Executor,
  order: WorkOrderRow,
  kinds: readonly InventoryDocumentKind[],
  /** Who reads: their own issues of the last hour may be undone. */
  userId: string | null = null,
) {
  const line = inventoryDocumentLineTable;
  const rows = await executor
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      kind: inventoryDocumentTable.kind,
      status: inventoryDocumentTable.status,
      postingDate: inventoryDocumentTable.postingDate,
      reference: inventoryDocumentTable.reference,
      stockPosted: inventoryDocumentTable.stockPosted,
      // A document moves one way only.
      direction: sql<"in" | "out" | null>`min(${line.direction})`,
      quantity: sql<string>`coalesce(sum(coalesce(${line.correctedQuantity}, ${line.quantity})), 0)::text`,
      lines: count(line.id),
      createdAt: inventoryDocumentTable.createdAt,
      postedBy: inventoryDocumentTable.postedBy,
      postedAt: inventoryDocumentTable.postedAt,
    })
    .from(inventoryDocumentTable)
    .leftJoin(line, eq(line.documentId, inventoryDocumentTable.id))
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.sourceType, WORK_ORDER_RECORD_TYPE),
        eq(inventoryDocumentTable.sourceId, order.id),
        inArray(inventoryDocumentTable.kind, [...kinds]),
      ),
    )
    .groupBy(inventoryDocumentTable.id)
    .orderBy(desc(inventoryDocumentTable.createdAt))
    .limit(MAX_DOCUMENTS);
  const now = new Date();
  return rows.map(({ postedBy, postedAt, ...row }) => ({
    ...row,
    quantity: addDecimal(row.quantity, "0"),
    undoUntil:
      userId === null || row.direction === null
        ? null
        : (undoDeadline(
            { ...row, postedBy, postedAt },
            [{ direction: row.direction }],
            userId,
            now,
          )?.toISOString() ?? null),
  }));
}

/** Picking lists of the order: transfers made for its task. */
function pickingLists(executor: Executor, order: WorkOrderRow) {
  return executor
    .select({
      id: inventoryDocumentTable.id,
      number: inventoryDocumentTable.number,
      status: inventoryDocumentTable.status,
    })
    .from(inventoryDocumentTable)
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.taskId, order.taskId),
        eq(inventoryDocumentTable.kind, "transfer"),
        eq(inventoryDocumentTable.purpose, "picking"),
      ),
    )
    .orderBy(desc(inventoryDocumentTable.createdAt))
    .limit(MAX_DOCUMENTS);
}

/** `mayReadStock` false: what is in stock stays out of the answer. */
export async function orderMaterials(
  executor: Executor,
  order: WorkOrderRow,
  mayReadStock: boolean,
  userId: string | null = null,
) {
  const [rows, inventory, settings] = await Promise.all([
    executor
      .select({
        material: workOrderMaterialTable,
        item: {
          id: itemTable.id,
          number: itemTable.number,
          revision: itemTable.revision,
          name: itemTable.name,
          tracking: itemTable.tracking,
          unit: unitTable.code,
          decimals: unitTable.decimals,
        },
        operation: {
          id: workOrderOperationTable.id,
          name: workOrderOperationTable.name,
        },
        bin: { id: registerItemTable.id, code: registerItemTable.code },
      })
      .from(workOrderMaterialTable)
      .innerJoin(itemTable, eq(itemTable.id, workOrderMaterialTable.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .leftJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.id, workOrderMaterialTable.operationId),
      )
      .leftJoin(
        registerItemTable,
        eq(registerItemTable.id, workOrderMaterialTable.binId),
      )
      .where(eq(workOrderMaterialTable.workOrderId, order.id))
      .orderBy(
        asc(workOrderMaterialTable.position),
        asc(workOrderMaterialTable.id),
      ),
    writesStock(order),
    loadProductionSettings(executor, order.workspaceId),
  ]);
  const coverage = mayReadStock
    ? await materialCoverage(executor, order)
    : null;
  const out = (
    await orderMovements(executor, {
      workspaceId: order.workspaceId,
      orderId: order.id,
      kind: "issue",
    })
  ).filter((row) => row.lotId);
  const lots = await lotNumbers(
    executor,
    out.flatMap((row) => row.lotId ?? []),
  );
  const onOrder = new Map<string, Map<string, string>>();
  for (const { sourceLineId, lotId, quantity } of out) {
    if (!lotId) continue;
    const byLot = onOrder.get(sourceLineId) ?? new Map<string, string>();
    // Out of stock is negative in the ledger.
    byLot.set(
      lotId,
      addDecimal(byLot.get(lotId) ?? "0", multiplyDecimal(quantity, "-1")),
    );
    onOrder.set(sourceLineId, byLot);
  }
  return {
    inventory,
    requireTrackedScan: settings.requireTrackedScan,
    materials: rows.map(({ material, item, operation, bin }) => {
      const stock =
        item.tracking === "none" ? undefined : coverage?.get(item.id);
      return {
        id: material.id,
        item,
        operation,
        bin,
        quantityPer: roundDecimal(material.quantityPer),
        scrapPercent: roundDecimal(material.scrapPercent, 3),
        required: roundDecimal(material.requiredQuantity),
        issued: roundDecimal(material.issuedQuantity),
        remaining: remaining(
          material.requiredQuantity,
          material.issuedQuantity,
        ),
        consume: material.consume,
        note: material.note,
        stock: stock
          ? {
              available: stock.available,
              promised: stock.promised,
              short: stock.short,
            }
          : null,
        lots: [...(onOrder.get(material.id) ?? new Map<string, string>())]
          .filter(([, quantity]) => compareDecimal(quantity, "0") > 0)
          .map(([lotId, quantity]) => ({
            lotId,
            number: lots.get(lotId) ?? "",
            quantity,
          })),
      };
    }),
    documents: await orderDocuments(executor, order, ["issue"], userId),
    pickingLists: await pickingLists(executor, order),
  };
}

async function lotNumbers(
  executor: Executor,
  lotIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(lotIds)];
  if (ids.length === 0) return new Map();
  const rows = await executor
    .select({ id: lotTable.id, number: lotTable.number })
    .from(lotTable)
    .where(inArray(lotTable.id, ids));
  return new Map(rows.map((row) => [row.id, row.number]));
}

export async function orderOutput(executor: Executor, order: WorkOrderRow) {
  const [inventory, units, receipts, [item], [bin]] = await Promise.all([
    writesStock(order),
    executor
      .select({
        lotId: workOrderUnitTable.lotId,
        number: lotTable.number,
        lotStatus: lotTable.status,
        status: workOrderUnitTable.status,
      })
      .from(workOrderUnitTable)
      .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
      .where(eq(workOrderUnitTable.workOrderId, order.id))
      .orderBy(asc(workOrderUnitTable.position), asc(workOrderUnitTable.id)),
    orderMovements(executor, {
      workspaceId: order.workspaceId,
      orderId: order.id,
      kind: "receipt",
    }),
    executor
      .select({
        tracking: itemTable.tracking,
        unit: unitTable.code,
        decimals: unitTable.decimals,
      })
      .from(itemTable)
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(eq(itemTable.id, order.itemId)),
    executor
      .select({ id: registerItemTable.id, code: registerItemTable.code })
      .from(registerItemTable)
      .where(eq(registerItemTable.id, order.outputBinId ?? "")),
  ]);
  const received = new Map<string, string>();
  for (const { lotId, quantity } of receipts) {
    if (lotId) {
      received.set(lotId, addDecimal(received.get(lotId) ?? "0", quantity));
    }
  }
  return {
    inventory,
    tracking: item?.tracking ?? "quantity",
    unit: item?.unit ?? "",
    decimals: item?.decimals ?? 0,
    quantity: roundDecimal(order.quantity),
    completed: roundDecimal(order.completedQuantity),
    received: roundDecimal(order.receivedQuantity),
    waiting: remaining(order.completedQuantity, order.receivedQuantity),
    bin: bin ?? null,
    units: units.map((unit) => ({
      ...unit,
      received: received.get(unit.lotId) ?? "0",
    })),
    documents: await orderDocuments(executor, order, ["receipt"]),
  };
}

/** Open demand of many items at once, for the stock list. */
export async function demandOf(
  executor: Executor,
  input: { workspaceId: string; itemIds: readonly string[] },
) {
  return [...(await openDemand(executor, input))].map(([key, quantity]) => {
    const [itemId = "", siteId = ""] = key.split("|");
    return { itemId, siteId: siteId || null, quantity };
  });
}

const MAX_DEMAND_ORDERS = 100;

/**
 * The released orders that still need one item, first due first. Orders of
 * hidden projects count in the total and are named to nobody.
 */
export async function itemDemand(
  executor: Executor,
  input: {
    workspaceId: string;
    itemId: string;
    hiddenProjectIds: readonly string[];
  },
) {
  const totals = await openDemand(executor, {
    workspaceId: input.workspaceId,
    itemIds: [input.itemId],
  });
  const rows = await executor
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      status: workOrderTable.status,
      dueDate: workOrderTable.dueDate,
      siteId: workOrderTable.siteId,
      projectId: taskTable.projectId,
      makes: {
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
      },
      required: sql<string>`sum(${workOrderMaterialTable.requiredQuantity})::text`,
      needed: sql<string>`sum(${workOrderMaterialTable.requiredQuantity} - ${workOrderMaterialTable.issuedQuantity})::text`,
    })
    .from(workOrderMaterialTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderMaterialTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .where(
      and(
        eq(workOrderMaterialTable.workspaceId, input.workspaceId),
        eq(workOrderMaterialTable.itemId, input.itemId),
        isDemand,
      ),
    )
    .groupBy(workOrderTable.id, taskTable.projectId, itemTable.id)
    .orderBy(
      sql`${workOrderTable.dueDate} asc nulls last`,
      asc(workOrderTable.createdAt),
    );
  const visible = rows.filter(
    (row) => !input.hiddenProjectIds.includes(row.projectId),
  );
  return {
    total: [...totals.values()].reduce(
      (sum, part) => addDecimal(sum, part),
      "0",
    ),
    sites: [...totals].map(([key, quantity]) => ({
      siteId: key.split("|")[1] || null,
      quantity,
    })),
    orders: visible
      .slice(0, MAX_DEMAND_ORDERS)
      .map(({ projectId: _, ...row }) => ({
        ...row,
        required: addDecimal(row.required, "0"),
        needed: addDecimal(row.needed, "0"),
      })),
    /** Orders the caller can't see, or beyond the first hundred. */
    more: rows.length - Math.min(visible.length, MAX_DEMAND_ORDERS),
  };
}
