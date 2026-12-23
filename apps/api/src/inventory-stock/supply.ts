import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  roundDecimal,
} from "@margaya/apps";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  demandForecastTable,
  inventoryDocumentTable,
  inventoryLedgerTable,
  itemTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  salesOrderLineTable,
  salesOrderTable,
  supplierTable,
  taskTable,
  workOrderMaterialTable,
  workOrderTable,
} from "../database/schema";
import { stockLevels } from "../inventory/balances";
import { addDays, mondayOf } from "../planning/dates";
import { lineDueDate } from "../purchase-order/queries";
import { isOpenOrder, lineStillToShip } from "../sales-order/queries";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { isDemand } from "../work-order-material/shortage";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { STOCK_ITEM_NOT_FOUND } from "./levels";

// Supply and demand next to stock: how fast an item is used (from the
// ledger), how long what is available lasts at that pace, and what is
// coming in or promised out. Each source is one grouped query over the
// whole page of items. A source answers only to people who may read it
// while its app is on; otherwise its figure is null. Quantities only.

/** Ledger rows that count as use: issues to orders and shipments, net of returns. */
export const USE_ENTRY_TYPES = ["issue", "issue_return", "shipment"] as const;

/** Purchase orders that count as on order: sent to the supplier, not all here. */
export const ON_ORDER_STATUSES = ["released", "partially_received"] as const;

const FORECAST_WEEKS = 4;
const CHART_WEEKS = 13;

export type SupplyRights = {
  orders: boolean;
  workOrders: boolean;
  salesOrders: boolean;
  forecast: boolean;
};

/** Which sources the caller may see: their right and their app. */
export async function supplyRights(
  c: Context,
  workspaceId: string,
): Promise<SupplyRights> {
  const both = async (
    permission: Parameters<typeof hasWorkspacePermission>[1],
    appKey: Parameters<typeof isWorkspaceAppEnabled>[1],
  ) =>
    (await hasWorkspacePermission(c, permission)) &&
    (await isWorkspaceAppEnabled(workspaceId, appKey));
  const [orders, workOrders, salesOrders, forecast] = await Promise.all([
    both({ purchase_order: ["read"] }, "purchasing"),
    both({ work_order: ["read"] }, "production"),
    both({ sales_order: ["read"] }, "sales"),
    both({ planning: ["read"] }, "planning"),
  ]);
  return { orders, workOrders, salesOrders, forecast };
}

/** Use per day over `days`, three decimals. */
export function perDay(used: string, days: number): string {
  return roundDecimal(divideDecimal(used, String(days), 6), 3);
}

/**
 * Whole days what is available lasts at the 90-day pace; null without use.
 * Nothing available is zero days.
 */
export function daysOfCover(available: string, used90: string): number | null {
  if (compareDecimal(used90, "0") <= 0) return null;
  if (compareDecimal(available, "0") <= 0) return 0;
  return Math.floor(
    Number(divideDecimal(available, divideDecimal(used90, "90", 9), 6)),
  );
}

const zero = (value: string | null | undefined) =>
  addDecimal(value ?? "0", "0");

type Window = { today: string; from90: string; from30: string };

async function windowOf(workspaceId: string): Promise<Window> {
  const today = await workspaceToday(workspaceId);
  // The last 30 and 90 days, today included.
  return { today, from90: addDays(today, -89), from30: addDays(today, -29) };
}

/** Ledger use in the window, not counting goods sent back to a supplier. */
const useRows = (where: SQL | undefined) =>
  and(
    inArray(inventoryLedgerTable.entryType, [...USE_ENTRY_TYPES]),
    sql`coalesce(${inventoryDocumentTable.sourceType}, '') <> 'supplier_return'`,
    where,
  );

async function usageOf(
  workspaceId: string,
  itemIds: readonly string[],
  window: Window,
  siteId?: string,
) {
  const rows = await db
    .select({
      itemId: inventoryLedgerTable.itemId,
      used30: sql<
        string | null
      >`(-sum(${inventoryLedgerTable.quantity}) filter (where ${inventoryLedgerTable.postingDate} >= ${window.from30}))::text`,
      used90: sql<
        string | null
      >`(-sum(${inventoryLedgerTable.quantity}))::text`,
    })
    .from(inventoryLedgerTable)
    .leftJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
    )
    .where(
      useRows(
        and(
          eq(inventoryLedgerTable.workspaceId, workspaceId),
          inArray(inventoryLedgerTable.itemId, [...itemIds]),
          gte(inventoryLedgerTable.postingDate, window.from90),
          lte(inventoryLedgerTable.postingDate, window.today),
          siteId ? eq(inventoryLedgerTable.siteId, siteId) : undefined,
        ),
      ),
    )
    .groupBy(inventoryLedgerTable.itemId);
  return new Map(rows.map((row) => [row.itemId, row]));
}

async function onOrderOf(
  workspaceId: string,
  itemIds: readonly string[],
  siteId?: string,
) {
  const rows = await db
    .select({
      itemId: purchaseOrderLineTable.itemId,
      quantity: sql<string>`sum((${purchaseOrderLineTable.quantity} - ${purchaseOrderLineTable.receivedQuantity}) * ${purchaseOrderLineTable.conversionFactor})::text`,
    })
    .from(purchaseOrderLineTable)
    .innerJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
    )
    .where(
      and(
        eq(purchaseOrderLineTable.workspaceId, workspaceId),
        inArray(purchaseOrderLineTable.itemId, [...itemIds]),
        eq(purchaseOrderLineTable.kind, "item"),
        isNull(purchaseOrderLineTable.shortClosedAt),
        // A drop shipment never reaches a site of ours.
        isNull(purchaseOrderLineTable.dropShipSalesOrderLineId),
        sql`${purchaseOrderLineTable.receivedQuantity} < ${purchaseOrderLineTable.quantity}`,
        inArray(purchaseOrderTable.status, [...ON_ORDER_STATUSES]),
        siteId ? eq(purchaseOrderTable.shipToSiteId, siteId) : undefined,
      ),
    )
    .groupBy(purchaseOrderLineTable.itemId);
  return new Map(rows.map((row) => [row.itemId ?? "", row.quantity]));
}

async function onWorkOrdersOf(
  workspaceId: string,
  itemIds: readonly string[],
  siteId?: string,
) {
  const rows = await db
    .select({
      itemId: workOrderMaterialTable.itemId,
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
        eq(workOrderMaterialTable.workspaceId, workspaceId),
        inArray(workOrderMaterialTable.itemId, [...itemIds]),
        isDemand,
        siteId ? eq(workOrderTable.siteId, siteId) : undefined,
      ),
    )
    .groupBy(workOrderMaterialTable.itemId);
  return new Map(rows.map((row) => [row.itemId, row.quantity]));
}

async function onSalesOrdersOf(
  workspaceId: string,
  itemIds: readonly string[],
  siteId?: string,
) {
  const rows = await db
    .select({
      itemId: salesOrderLineTable.itemId,
      quantity: sql<string>`sum(${salesOrderLineTable.quantity} - ${salesOrderLineTable.shippedQuantity})::text`,
    })
    .from(salesOrderLineTable)
    .innerJoin(
      salesOrderTable,
      eq(salesOrderTable.id, salesOrderLineTable.orderId),
    )
    .where(
      and(
        eq(salesOrderTable.workspaceId, workspaceId),
        inArray(salesOrderLineTable.itemId, [...itemIds]),
        isOpenOrder,
        lineStillToShip,
        siteId ? eq(salesOrderTable.siteId, siteId) : undefined,
      ),
    )
    .groupBy(salesOrderLineTable.itemId);
  return new Map(rows.map((row) => [row.itemId ?? "", row.quantity]));
}

async function forecastOf(
  workspaceId: string,
  itemIds: readonly string[],
  today: string,
  siteId?: string,
) {
  const from = mondayOf(today);
  const rows = await db
    .select({
      itemId: demandForecastTable.itemId,
      quantity: sql<string>`sum(${demandForecastTable.quantity})::text`,
    })
    .from(demandForecastTable)
    .where(
      and(
        eq(demandForecastTable.workspaceId, workspaceId),
        inArray(demandForecastTable.itemId, [...itemIds]),
        gte(demandForecastTable.week, from),
        lt(demandForecastTable.week, addDays(from, FORECAST_WEEKS * 7)),
        siteId ? eq(demandForecastTable.siteId, siteId) : undefined,
      ),
    )
    .groupBy(demandForecastTable.itemId);
  return new Map(rows.map((row) => [row.itemId, row.quantity]));
}

const skip = async () => new Map<string, string>();

/**
 * The figures of many items at once. `available` comes from the balances,
 * so days of cover use the same "available" as the stock list.
 */
export async function stockSupply(input: {
  workspaceId: string;
  itemIds: readonly string[];
  siteId?: string;
  rights: SupplyRights;
}) {
  const { workspaceId, siteId, rights } = input;
  const itemIds = [...new Set(input.itemIds)];
  const window = await windowOf(workspaceId);
  if (itemIds.length === 0) return { today: window.today, items: [] };
  const [levels, usage, onOrder, onWork, onSales, forecast] = await Promise.all(
    [
      stockLevels(db, { workspaceId, itemIds, siteId }),
      usageOf(workspaceId, itemIds, window, siteId),
      rights.orders ? onOrderOf(workspaceId, itemIds, siteId) : skip(),
      rights.workOrders ? onWorkOrdersOf(workspaceId, itemIds, siteId) : skip(),
      rights.salesOrders
        ? onSalesOrdersOf(workspaceId, itemIds, siteId)
        : skip(),
      rights.forecast
        ? forecastOf(workspaceId, itemIds, window.today, siteId)
        : skip(),
    ],
  );
  return {
    today: window.today,
    items: itemIds.map((itemId) => {
      const available = levels
        .filter((level) => level.itemId === itemId)
        .reduce((sum, level) => addDecimal(sum, level.available), "0");
      const used = usage.get(itemId);
      // Returns can outweigh use in a window: that is no use, not negative.
      const used30 = maxZero(zero(used?.used30));
      const used90 = maxZero(zero(used?.used90));
      return {
        itemId,
        available,
        used30,
        used90,
        perDay30: perDay(used30, 30),
        perDay90: perDay(used90, 90),
        daysOfCover: daysOfCover(available, used90),
        onOrder: rights.orders ? zero(onOrder.get(itemId)) : null,
        onWorkOrders: rights.workOrders ? zero(onWork.get(itemId)) : null,
        onSalesOrders: rights.salesOrders ? zero(onSales.get(itemId)) : null,
        forecast: rights.forecast ? zero(forecast.get(itemId)) : null,
      };
    }),
  };
}

const maxZero = (value: string) =>
  compareDecimal(value, "0") < 0 ? "0" : value;

/** Use per week over the last 13, oldest first; the last week is this one. */
export function weekBuckets(
  today: string,
  rows: readonly { day: string; used: string }[],
) {
  const last = mondayOf(today);
  const weeks = Array.from({ length: CHART_WEEKS }, (_, index) =>
    addDays(last, (index - CHART_WEEKS + 1) * 7),
  );
  const used = new Map(weeks.map((week) => [week, "0"]));
  for (const row of rows) {
    const week = mondayOf(row.day);
    const sum = used.get(week);
    if (sum !== undefined) used.set(week, addDecimal(sum, row.used));
  }
  return weeks.map((start) => ({
    start,
    used: maxZero(used.get(start) ?? "0"),
  }));
}

const MAX_INCOMING = 10;

/**
 * One item: the figures, its use per week, and the purchase orders it is on.
 * An order of a project the caller can't see counts in the total and is not
 * listed.
 */
export async function itemSupply(input: {
  workspaceId: string;
  itemId: string;
  siteId?: string;
  rights: SupplyRights;
  hiddenProjectIds: readonly string[];
}) {
  const { workspaceId, itemId, siteId, rights } = input;
  const hidden = input.hiddenProjectIds;
  const [item] = await db
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!item) throw new HTTPException(404, { message: STOCK_ITEM_NOT_FOUND });
  const summary = await stockSupply({
    workspaceId,
    itemIds: [itemId],
    siteId,
    rights,
  });
  const today = summary.today;
  const firstWeek = addDays(mondayOf(today), -(CHART_WEEKS - 1) * 7);
  const [daily, incoming] = await Promise.all([
    db
      .select({
        day: sql<string>`${inventoryLedgerTable.postingDate}::text`,
        used: sql<string>`(-sum(${inventoryLedgerTable.quantity}))::text`,
      })
      .from(inventoryLedgerTable)
      .leftJoin(
        inventoryDocumentTable,
        eq(inventoryDocumentTable.id, inventoryLedgerTable.documentId),
      )
      .where(
        useRows(
          and(
            eq(inventoryLedgerTable.workspaceId, workspaceId),
            eq(inventoryLedgerTable.itemId, itemId),
            gte(inventoryLedgerTable.postingDate, firstWeek),
            lte(inventoryLedgerTable.postingDate, today),
            siteId ? eq(inventoryLedgerTable.siteId, siteId) : undefined,
          ),
        ),
      )
      .groupBy(inventoryLedgerTable.postingDate),
    rights.orders
      ? db
          .select({
            orderId: purchaseOrderTable.id,
            number: purchaseOrderTable.number,
            supplierName: supplierTable.name,
            dueDate: sql<string | null>`${lineDueDate}::text`,
            quantity: sql<string>`((${purchaseOrderLineTable.quantity} - ${purchaseOrderLineTable.receivedQuantity}) * ${purchaseOrderLineTable.conversionFactor})::text`,
          })
          .from(purchaseOrderLineTable)
          .innerJoin(
            purchaseOrderTable,
            eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
          )
          .innerJoin(
            supplierTable,
            eq(supplierTable.id, purchaseOrderTable.supplierId),
          )
          .where(
            and(
              eq(purchaseOrderLineTable.workspaceId, workspaceId),
              eq(purchaseOrderLineTable.itemId, itemId),
              eq(purchaseOrderLineTable.kind, "item"),
              isNull(purchaseOrderLineTable.shortClosedAt),
              isNull(purchaseOrderLineTable.dropShipSalesOrderLineId),
              sql`${purchaseOrderLineTable.receivedQuantity} < ${purchaseOrderLineTable.quantity}`,
              inArray(purchaseOrderTable.status, [...ON_ORDER_STATUSES]),
              siteId ? eq(purchaseOrderTable.shipToSiteId, siteId) : undefined,
              hidden.length > 0
                ? or(
                    isNull(purchaseOrderTable.projectId),
                    notInArray(purchaseOrderTable.projectId, [...hidden]),
                  )
                : undefined,
            ),
          )
          .orderBy(
            sql`${lineDueDate} asc nulls last`,
            asc(purchaseOrderTable.number),
          )
          .limit(MAX_INCOMING)
      : Promise.resolve(null),
  ]);
  const figures = summary.items[0];
  return {
    today,
    ...(figures ?? {
      itemId,
      available: "0",
      used30: "0",
      used90: "0",
      perDay30: "0",
      perDay90: "0",
      daysOfCover: null,
      onOrder: null,
      onWorkOrders: null,
      onSalesOrders: null,
      forecast: null,
    }),
    weeks: weekBuckets(today, daily),
    incoming:
      incoming?.map((row) => ({
        ...row,
        quantity: zero(row.quantity),
        late: row.dueDate !== null && row.dueDate < today,
      })) ?? null,
  };
}
