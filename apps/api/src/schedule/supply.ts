import { addDecimal, compareDecimal, multiplyDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { addDays } from "../calendar/windows";
import {
  inventoryItemSettingsTable,
  itemTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  type SCHEDULE_DEADLINES,
  supplierItemTable,
  workOrderMaterialTable,
} from "../database/schema";
import { stockLevels } from "../inventory/balances";
import type { Executor } from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { lineDueDate } from "../purchase-order/queries";
import { demandKey } from "../work-order-material/shortage";
import { group, inChunks } from "./group";
import type { OperationFacts, OrderFacts } from "./load";
import { type MaterialGap, type MaterialNeed, materialGaps } from "./material";

// What the operations need to begin: parts made by other orders, and
// material from stock or from a supplier.

type MaterialLine = {
  orderId: string;
  operationId: string | null;
  itemId: string;
  required: string;
  issued: string;
  tracking: string;
};

export function loadMaterialLines(
  executor: Executor,
  orderIds: readonly string[],
): Promise<MaterialLine[]> {
  const table = workOrderMaterialTable;
  return inChunks(orderIds, (ids) =>
    executor
      .select({
        orderId: table.workOrderId,
        operationId: table.operationId,
        itemId: table.itemId,
        required: table.requiredQuantity,
        issued: table.issuedQuantity,
        tracking: itemTable.tracking,
      })
      .from(table)
      .innerJoin(itemTable, eq(itemTable.id, table.itemId))
      .where(inArray(table.workOrderId, ids))
      .orderBy(asc(table.position), asc(table.id)),
  );
}

/**
 * An order that makes a part for another one comes before the operation that
 * takes the part, or before its first ones when no line says which.
 */
export function linkParts(
  orders: readonly OrderFacts[],
  operations: readonly OperationFacts[],
  materials: readonly Pick<
    MaterialLine,
    "orderId" | "operationId" | "itemId"
  >[],
): void {
  const byOrder = group(operations, ({ orderId }) => orderId);
  // Read before any link between orders is added.
  const own = new Map(operations.map((one) => [one.id, [...one.dependsOn]]));
  const followed = new Set([...own.values()].flat());
  for (const child of orders) {
    const parent = child.parentId ? byOrder.get(child.parentId) : undefined;
    if (!parent) continue;
    const last = (byOrder.get(child.id) ?? [])
      .map(({ id }) => id)
      .filter((id) => !followed.has(id));
    const taking = new Set(
      materials
        .filter(
          (line) =>
            line.orderId === child.parentId && line.itemId === child.itemId,
        )
        .map(({ operationId }) => operationId),
    );
    const named = parent.filter(({ id }) => taking.has(id));
    const waiting =
      named.length > 0
        ? named
        : parent.filter(({ id }) => own.get(id)?.length === 0);
    for (const operation of waiting) {
      if (!operation.startedAt) operation.dependsOn.push(...last);
    }
  }
}

export const PRIORITY = { urgent: 0, high: 1, normal: 2, low: 3 } as const;
const URGENCY = ["asap", "hard", "soft", "none"] satisfies readonly [
  ...(typeof SCHEDULE_DEADLINES)[number][],
];

/** Who gets what there is first: the order the plan takes them in. */
export function bySupply(a: OrderFacts, b: OrderFacts): number {
  return (
    URGENCY.indexOf(a.deadline) - URGENCY.indexOf(b.deadline) ||
    PRIORITY[a.priority] - PRIORITY[b.priority] ||
    (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : 1)
  );
}

function needsOf(
  orders: readonly OrderFacts[],
  operations: readonly OperationFacts[],
  materials: readonly MaterialLine[],
): MaterialNeed[] {
  const byOrder = group(operations, ({ orderId }) => orderId);
  const ofOrder = group(materials, ({ orderId }) => orderId);
  const isOpen = new Set(operations.map(({ id }) => id));
  const made = new Set(
    orders.map(({ parentId, itemId }) => `${parentId}|${itemId}`),
  );
  return [...orders].sort(bySupply).flatMap((order) =>
    (ofOrder.get(order.id) ?? []).flatMap((line) => {
      const quantity = addDecimal(
        line.required,
        multiplyDecimal(line.issued, "-1"),
      );
      // Without an operation it is needed by the first one still open.
      const operationId = line.operationId ?? byOrder.get(order.id)?.[0]?.id;
      if (
        !order.siteId ||
        !operationId ||
        !isOpen.has(operationId) ||
        line.tracking === "none" ||
        compareDecimal(quantity, "0") <= 0 ||
        // The plan already waits for the order that makes it.
        made.has(`${order.id}|${line.itemId}`)
      ) {
        return [];
      }
      return {
        operationId,
        itemId: line.itemId,
        stockKey: demandKey(line.itemId, order.siteId),
        quantity,
      };
    }),
  );
}

/** What is missing, and when it should be there. Nothing without stock. */
export async function loadGaps(
  executor: Executor,
  input: {
    workspaceId: string;
    orders: readonly OrderFacts[];
    operations: readonly OperationFacts[];
    materials: readonly MaterialLine[];
    /** YYYY-MM-DD in the workspace's zone. */
    today: string;
  },
): Promise<MaterialGap[]> {
  const { workspaceId, today } = input;
  if (!(await isInventoryAppOn(workspaceId))) return [];
  const needs = needsOf(input.orders, input.operations, input.materials);
  if (needs.length === 0) return [];
  const itemIds = [...new Set(needs.map(({ itemId }) => itemId))];
  const levels = await stockLevels(executor, { workspaceId, itemIds });
  const lines = purchaseOrderLineTable;
  const incoming = await executor
    .select({
      itemId: lines.itemId,
      siteId: purchaseOrderTable.shipToSiteId,
      day: sql<string>`${lineDueDate}::text`,
      quantity: sql<string>`round((${lines.quantity} - ${lines.receivedQuantity}) * ${lines.conversionFactor}, 6)::text`,
    })
    .from(lines)
    .innerJoin(purchaseOrderTable, eq(purchaseOrderTable.id, lines.orderId))
    .where(
      and(
        eq(lines.workspaceId, workspaceId),
        inArray(purchaseOrderTable.status, ["released", "partially_received"]),
        inArray(lines.itemId, itemIds),
        isNull(lines.shortClosedAt),
        sql`${lines.receivedQuantity} < ${lines.quantity}`,
        sql`${lineDueDate} is not null`,
      ),
    )
    .orderBy(sql`${lineDueDate}`, asc(lines.id));
  const settings = inventoryItemSettingsTable;
  const atSite = await executor
    .select({
      itemId: settings.itemId,
      siteId: settings.siteId,
      days: settings.leadTimeDays,
    })
    .from(settings)
    .where(
      and(
        eq(settings.workspaceId, workspaceId),
        inArray(settings.itemId, itemIds),
        isNotNull(settings.leadTimeDays),
      ),
    );
  const fromSupplier = await executor
    .select({
      itemId: supplierItemTable.itemId,
      days: sql<number>`(array_agg(${supplierItemTable.leadTimeDays} order by ${supplierItemTable.preferred} desc, ${supplierItemTable.leadTimeDays}))[1]`,
    })
    .from(supplierItemTable)
    .where(
      and(
        eq(supplierItemTable.workspaceId, workspaceId),
        inArray(supplierItemTable.itemId, itemIds),
        eq(supplierItemTable.active, true),
        isNotNull(supplierItemTable.leadTimeDays),
      ),
    )
    .groupBy(supplierItemTable.itemId);
  const siteDays = new Map(
    atSite.map((row) => [demandKey(row.itemId, row.siteId), row.days]),
  );
  const supplierDays = new Map(
    fromSupplier.map((row) => [row.itemId, row.days]),
  );
  return materialGaps({
    needs,
    stock: new Map(
      levels.map((row) => [demandKey(row.itemId, row.siteId), row.available]),
    ),
    arrivals: group(
      // What should have come already comes today at the earliest.
      incoming.map(({ itemId, siteId, day, quantity }) => ({
        key: demandKey(itemId ?? "", siteId),
        day: day > today ? day : today,
        quantity,
      })),
      ({ key }) => key,
    ),
    ifOrderedNow: new Map(
      needs.flatMap(({ itemId, stockKey }) => {
        const days = siteDays.get(stockKey) ?? supplierDays.get(itemId);
        return days == null ? [] : [[stockKey, addDays(today, days)]];
      }),
    ),
  });
}
