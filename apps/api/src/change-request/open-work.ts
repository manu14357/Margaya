import { addDecimal } from "@margaya/apps";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Context } from "hono";
import db from "../database";
import {
  customerTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  salesOrderLineTable,
  salesOrderTable,
  siteTable,
  supplierTable,
  taskTable,
  workOrderMaterialTable,
  workOrderTable,
} from "../database/schema";
import { stockLevels } from "../inventory/balances";
import { lineDueDate } from "../purchase-order/queries";
import {
  isOpenOrder as isOpenSalesOrder,
  linePromised,
  lineStillToShip,
} from "../sales-order/queries";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import { enabledWorkspaceApps } from "../workspace-app/gate";

// The open work an engineering change lands on, per affected item: work
// orders that make or use it, purchase and sales order lines still to come
// or to ship, and the stock on hand. Quantities only, never a price. Each
// part is null when the reader may not see it (no read right, or its app
// is off). Work orders and purchase orders of hidden projects are counted
// in `more`, never named.

export const OPEN_WORK_LIMIT = 20;

export type OpenWorkReach = {
  workOrders: boolean;
  purchases: boolean;
  sales: boolean;
  stock: boolean;
};

/** What the caller may read: each part needs its app on and its read right. */
export async function openWorkReach(c: Context): Promise<OpenWorkReach> {
  const workspaceId = c.get("workspaceId") as string;
  const [can, apps] = await Promise.all([
    workspacePermissionChecker(c),
    enabledWorkspaceApps(workspaceId),
  ]);
  const on = new Set(apps);
  return {
    workOrders: on.has("production") && can({ work_order: ["read"] }),
    purchases: on.has("purchasing") && can({ purchase_order: ["read"] }),
    sales: on.has("sales") && can({ sales_order: ["read"] }),
    stock: on.has("inventory") && can({ stock: ["read"] }),
  };
}

const OPEN_WORK_ORDER = ["draft", "released", "in_progress", "paused"] as const;
const OPEN_PURCHASE = [
  "draft",
  "in_approval",
  "released",
  "partially_received",
] as const;

const trimmed = (value: string) => addDecimal(value, "0");

/** Soonest first, undated last, then by number. */
const byDue = <T extends { dueDate: string | null; number: string }>(
  a: T,
  b: T,
) =>
  (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
  a.number.localeCompare(b.number);

function capped<T>(visible: T[], total: number) {
  return {
    rows: visible.slice(0, OPEN_WORK_LIMIT),
    more: total - Math.min(visible.length, OPEN_WORK_LIMIT),
  };
}

async function workOrdersOf(
  workspaceId: string,
  itemId: string,
  hidden: readonly string[],
) {
  const open = inArray(workOrderTable.status, [...OPEN_WORK_ORDER]);
  const makes = await db
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      status: workOrderTable.status,
      dueDate: workOrderTable.dueDate,
      quantity: sql<string>`${workOrderTable.quantity} - ${workOrderTable.receivedQuantity}`,
      taskId: workOrderTable.taskId,
      projectId: taskTable.projectId,
    })
    .from(workOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(workOrderTable.workspaceId, workspaceId),
        eq(workOrderTable.itemId, itemId),
        isNull(taskTable.deletedAt),
        open,
      ),
    );
  const uses = await db
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      status: workOrderTable.status,
      dueDate: workOrderTable.dueDate,
      quantity: sql<string>`sum(${workOrderMaterialTable.requiredQuantity} - ${workOrderMaterialTable.issuedQuantity})::text`,
      taskId: workOrderTable.taskId,
      projectId: taskTable.projectId,
    })
    .from(workOrderMaterialTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderMaterialTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(
      and(
        eq(workOrderMaterialTable.workspaceId, workspaceId),
        eq(workOrderMaterialTable.itemId, itemId),
        ne(workOrderTable.itemId, itemId),
        isNull(taskTable.deletedAt),
        sql`${workOrderMaterialTable.requiredQuantity} > ${workOrderMaterialTable.issuedQuantity}`,
        open,
      ),
    )
    .groupBy(workOrderTable.id, taskTable.projectId);
  const all = [
    ...makes.map((row) => ({ ...row, role: "makes" as const })),
    ...uses.map((row) => ({ ...row, role: "uses" as const })),
  ].sort(byDue);
  const visible = all
    .filter((row) => !hidden.includes(row.projectId))
    .map(({ quantity, ...row }) => ({ ...row, quantity: trimmed(quantity) }));
  return capped(visible, all.length);
}

async function purchaseLinesOf(
  workspaceId: string,
  itemId: string,
  hidden: readonly string[],
) {
  const lines = purchaseOrderLineTable;
  const orders = purchaseOrderTable;
  const rows = await db
    .select({
      id: lines.id,
      orderId: orders.id,
      number: orders.number,
      status: orders.status,
      supplierName: supplierTable.name,
      dueDate: sql<string | null>`${lineDueDate}::text`,
      // In the item's own unit, the way stock counts it.
      quantity: sql<string>`((${lines.quantity} - ${lines.receivedQuantity}) * ${lines.conversionFactor})::text`,
      projectId: orders.projectId,
    })
    .from(lines)
    .innerJoin(orders, eq(orders.id, lines.orderId))
    .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
    .where(
      and(
        eq(lines.workspaceId, workspaceId),
        eq(lines.itemId, itemId),
        eq(lines.kind, "item"),
        isNull(lines.shortClosedAt),
        sql`${lines.receivedQuantity} < ${lines.quantity}`,
        inArray(orders.status, [...OPEN_PURCHASE]),
      ),
    );
  const sorted = rows.sort(byDue);
  const visible = sorted
    .filter((row) => !row.projectId || !hidden.includes(row.projectId))
    .map(({ projectId: _, quantity, ...row }) => ({
      ...row,
      quantity: trimmed(quantity),
    }));
  return capped(visible, sorted.length);
}

async function salesLinesOf(workspaceId: string, itemId: string) {
  const lines = salesOrderLineTable;
  const orders = salesOrderTable;
  const rows = await db
    .select({
      id: lines.id,
      orderId: orders.id,
      number: orders.number,
      status: orders.status,
      customerName: customerTable.name,
      dueDate: sql<string | null>`${linePromised}::text`,
      quantity: sql<string>`(${lines.quantity} - ${lines.shippedQuantity})::text`,
    })
    .from(lines)
    .innerJoin(orders, eq(orders.id, lines.orderId))
    .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
    .where(
      and(
        eq(orders.workspaceId, workspaceId),
        eq(lines.itemId, itemId),
        isOpenSalesOrder,
        lineStillToShip,
      ),
    );
  const sorted = rows
    .sort(byDue)
    .map((row) => ({ ...row, quantity: trimmed(row.quantity) }));
  return capped(sorted, sorted.length);
}

async function stockOf(workspaceId: string, itemIds: readonly string[]) {
  const levels = await stockLevels(db, { workspaceId, itemIds });
  const siteIds = [...new Set(levels.map((level) => level.siteId))];
  const sites = siteIds.length
    ? await db
        .select({ id: siteTable.id, name: siteTable.name })
        .from(siteTable)
        .where(inArray(siteTable.id, siteIds))
    : [];
  const siteName = new Map(sites.map((site) => [site.id, site.name]));
  const byItem = new Map<
    string,
    {
      onHand: string;
      available: string;
      sites: { siteId: string; name: string; onHand: string }[];
    }
  >();
  for (const id of itemIds) {
    byItem.set(id, { onHand: "0", available: "0", sites: [] });
  }
  for (const level of levels) {
    const entry = byItem.get(level.itemId);
    if (!entry || level.onHand === "0") continue;
    entry.onHand = addDecimal(entry.onHand, level.onHand);
    entry.available = addDecimal(entry.available, level.available);
    entry.sites.push({
      siteId: level.siteId,
      name: siteName.get(level.siteId) ?? "",
      onHand: level.onHand,
    });
  }
  for (const entry of byItem.values()) {
    entry.sites.sort((a, b) => a.name.localeCompare(b.name));
  }
  return byItem;
}

/** The open work of each item, keyed by item id. */
export async function openWorkFor(
  workspaceId: string,
  itemIds: readonly string[],
  reach: OpenWorkReach,
  hiddenProjectIds: readonly string[],
) {
  const ids = [...new Set(itemIds)];
  const stock = reach.stock ? await stockOf(workspaceId, ids) : null;
  const out = new Map<
    string,
    {
      workOrders: Awaited<ReturnType<typeof workOrdersOf>> | null;
      purchaseLines: Awaited<ReturnType<typeof purchaseLinesOf>> | null;
      salesLines: Awaited<ReturnType<typeof salesLinesOf>> | null;
      stock: NonNullable<ReturnType<NonNullable<typeof stock>["get"]>> | null;
    }
  >();
  for (const id of ids) {
    out.set(id, {
      workOrders: reach.workOrders
        ? await workOrdersOf(workspaceId, id, hiddenProjectIds)
        : null,
      purchaseLines: reach.purchases
        ? await purchaseLinesOf(workspaceId, id, hiddenProjectIds)
        : null,
      salesLines: reach.sales ? await salesLinesOf(workspaceId, id) : null,
      stock: stock?.get(id) ?? null,
    });
  }
  return out;
}
