import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  taskTable,
  type WorkOrderStatus,
  workOrderMaterialTable,
  workOrderTable,
} from "../database/schema";
import { stockLevels } from "../inventory/balances";
import {
  type Executor,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import type { PostingProblem } from "../utils/posting";
import type { WorkOrderRow } from "../work-order/service";
import { remaining } from "./allocation";
import { loadMaterials, writesStock } from "./common";

// What orders on the floor still need ("open demand"), and whether one
// order's material is there.

/** Orders that will still take material. A draft promises nothing yet. */
export const DEMAND_STATUSES: readonly WorkOrderStatus[] = [
  "released",
  "in_progress",
  "paused",
];

/** Orders whose material still counts as needed; tasks in the trash don't. */
export const isDemand = and(
  inArray(workOrderTable.status, [...DEMAND_STATUSES]),
  isNull(taskTable.deletedAt),
  sql`${workOrderMaterialTable.requiredQuantity} > ${workOrderMaterialTable.issuedQuantity}`,
);

export const demandKey = (itemId: string, siteId: string | null) =>
  `${itemId}|${siteId ?? ""}`;

/** Still needed per item and site, over every released order. */
export async function openDemand(
  executor: Executor,
  input: {
    workspaceId: string;
    itemIds: readonly string[];
    exceptOrderId?: string;
  },
): Promise<Map<string, string>> {
  if (input.itemIds.length === 0) return new Map();
  const rows = await executor
    .select({
      itemId: workOrderMaterialTable.itemId,
      siteId: workOrderTable.siteId,
      quantity: sql<string>`sum(${workOrderMaterialTable.requiredQuantity} - ${workOrderMaterialTable.issuedQuantity})::text`,
    })
    .from(workOrderMaterialTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderMaterialTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(workOrderMaterialTable.workspaceId, input.workspaceId),
        inArray(workOrderMaterialTable.itemId, [...new Set(input.itemIds)]),
        isDemand,
        input.exceptOrderId
          ? ne(workOrderTable.id, input.exceptOrderId)
          : undefined,
      ),
    )
    .groupBy(workOrderMaterialTable.itemId, workOrderTable.siteId);
  return new Map(
    rows.map((row) => [
      demandKey(row.itemId, row.siteId),
      addDecimal(row.quantity, "0"),
    ]),
  );
}

export type ItemCoverage = {
  itemId: string;
  /** Still to issue on this order, over all its lines. */
  needed: string;
  /** In stock at the site and free to use. */
  available: string;
  /** Other released orders at the site still need this much. */
  promised: string;
  short: boolean;
};

/**
 * Compares what the order still needs with what is free at its site. Null
 * when there is no stock to compare with: Inventory off, or no site.
 */
export async function materialCoverage(
  executor: Executor,
  order: WorkOrderRow,
): Promise<Map<string, ItemCoverage> | null> {
  if (!order.siteId || !(await writesStock(order))) return null;
  const { workspaceId, siteId } = order;
  const materials = await loadMaterials(executor, order.id);
  const items = await loadStockItems(
    executor,
    workspaceId,
    materials.map((material) => material.itemId),
  );
  const needed = new Map<string, string>();
  for (const material of materials) {
    if (items.get(material.itemId)?.tracking === "none") continue;
    needed.set(
      material.itemId,
      addDecimal(
        needed.get(material.itemId) ?? "0",
        remaining(material.requiredQuantity, material.issuedQuantity),
      ),
    );
  }
  const itemIds = [...needed.keys()];
  const levels = new Map(
    (await stockLevels(executor, { workspaceId, itemIds, siteId })).map(
      (level) => [level.itemId, level.available],
    ),
  );
  const promised = await openDemand(executor, {
    workspaceId,
    itemIds,
    exceptOrderId: order.id,
  });
  return new Map(
    [...needed].map(([itemId, quantity]) => {
      const available = levels.get(itemId) ?? "0";
      const others = promised.get(demandKey(itemId, siteId)) ?? "0";
      return [
        itemId,
        {
          itemId,
          needed: quantity,
          available,
          promised: others,
          short: compareDecimal(remaining(available, others), quantity) < 0,
        },
      ];
    }),
  );
}

/** The release check's material warnings, one per item. */
export async function shortageProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  const coverage = await materialCoverage(executor, order);
  if (!coverage) return [];
  const short = [...coverage.values()].filter((item) => item.short);
  const items = await loadStockItems(
    executor,
    order.workspaceId,
    short.map((item) => item.itemId),
  );
  return short.flatMap(({ itemId, needed, available, promised }) => {
    const item = items.get(itemId);
    if (!item) return [];
    const label = stockItemLabel(item);
    const free = remaining(available, promised);
    return [
      {
        code: "material_short",
        severity: "warn" as const,
        message: `${label}: ${needed} ${item.unitCode} needed, ${free} free at this site.`,
        values: { item: label, needed, free, available, unit: item.unitCode },
        target: { type: "item", id: itemId },
      },
    ];
  });
}
