import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  demandForecastTable,
  inventoryBalanceTable,
  inventoryItemSettingsTable,
  inventoryLocationTable,
  itemMethodLineTable,
  itemMethodTable,
  itemPlanningTable,
  itemTable,
  lotTable,
  plannedOrderTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  salesOrderLineTable,
  salesOrderTable,
  supplierItemTable,
  unitTable,
  workOrderMaterialTable,
  workOrderTable,
} from "../database/schema";
import { dropShipOutstanding } from "../drop-ship/service";
import { availableSumOn } from "../inventory/balances";
import type { Executor } from "../inventory/catalog";
import { lineDueDate } from "../purchase-order/queries";
import {
  isOpenOrder,
  linePromised,
  lineStillToShip,
} from "../sales-order/queries";
import { workspaceToday } from "../utils/timezone";
import { chosenPartsOf, inWorkOf } from "./configured";
import { addDays } from "./dates";
import {
  type BomLine,
  bomLineOf,
  type DemandRow,
  type ForecastRow,
  type ItemFacts,
  type ItemSettings,
  type KeptOrder,
  type PlanFacts,
  pairKey,
  type SupplyRow,
} from "./engine";
import { soldByWeek } from "./forecast";
import { loadPlanningSettings, type PlanningSettings } from "./settings";
import { defaultPlanningSite } from "./sites";

// Reads what a plan needs, in a handful of queries per workspace. Quantities
// and dates only: no price, cost or person is read.

const num = (value: string | number | null | undefined) =>
  value === null || value === undefined ? 0 : Number(value);
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;
const maybe = (value: string | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

/**
 * Orders that count as supply; a draft is not, unless planning made it. A
 * completed one counts until its pieces are received into stock.
 */
export const SUPPLY_ORDER_STATUSES = [
  "released",
  "in_progress",
  "paused",
  "completed",
] as const;
export const SUPPLY_PURCHASE_STATUSES = [
  "in_approval",
  "released",
  "partially_received",
] as const;

export type LoadedFacts = {
  facts: PlanFacts;
  settings: PlanningSettings;
  defaultSiteId: string | null;
  /** Read before anything else: a person's change after it means "plan again". */
  readAt: Date;
};

export async function loadPlanFacts(
  executor: Executor,
  workspaceId: string,
  input: { now?: Date; keepAllPlanned?: boolean } = {},
): Promise<LoadedFacts> {
  const readAt = input.now ?? new Date();
  const settings = await loadPlanningSettings(executor, workspaceId);
  const today = await workspaceToday(workspaceId, executor, readAt);
  const defaultSiteId = await defaultPlanningSite(executor, workspaceId);
  const siteOf = (siteId: string | null) => siteId ?? defaultSiteId;
  const empty: PlanFacts = {
    today,
    horizonWeeks: settings.horizonWeeks,
    toleranceDays: settings.toleranceDays,
    items: new Map(),
    bom: new Map(),
    settings: new Map(),
    defaults: defaultsOf(settings),
    stock: new Map(),
    demand: [],
    supply: [],
    forecasts: [],
    kept: [],
  };
  if (!defaultSiteId) {
    return { facts: empty, settings, defaultSiteId, readAt };
  }

  // Planned orders first: the run checks them again before it saves.
  const plannedRows = await executor
    .select()
    .from(plannedOrderTable)
    .where(eq(plannedOrderTable.workspaceId, workspaceId));

  const items = await executor
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      supply: itemTable.supply,
      decimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        eq(itemTable.active, true),
        ne(itemTable.kind, "service"),
      ),
    );
  const itemFacts = new Map<string, ItemFacts>(
    items.map((row) => [
      row.id,
      {
        id: row.id,
        label: row.revision ? `${row.number} ${row.revision}` : row.number,
        supply: row.supply === "make" ? "make" : "buy",
        decimals: row.decimals,
      },
    ]),
  );

  const lines = await executor
    .select({
      parentId: itemMethodLineTable.parentItemId,
      componentId: itemMethodLineTable.componentItemId,
      quantity: itemMethodLineTable.quantity,
      factor: itemMethodLineTable.conversionFactor,
      scrap: itemMethodLineTable.scrapPercent,
      lineType: itemMethodLineTable.lineType,
    })
    .from(itemMethodLineTable)
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodLineTable.methodId),
    )
    .where(
      and(
        eq(itemMethodLineTable.workspaceId, workspaceId),
        eq(itemMethodTable.status, "active"),
      ),
    )
    .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));
  const bom = new Map<string, BomLine[]>();
  for (const line of lines) {
    if (!itemFacts.has(line.componentId)) continue;
    const list = bom.get(line.parentId) ?? [];
    list.push(bomLineOf(line));
    bom.set(line.parentId, list);
  }

  const stockRows = await executor
    .select({
      itemId: inventoryBalanceTable.itemId,
      siteId: inventoryBalanceTable.siteId,
      available: availableSumOn(today),
    })
    .from(inventoryBalanceTable)
    .leftJoin(
      inventoryLocationTable,
      eq(inventoryLocationTable.registerItemId, inventoryBalanceTable.binId),
    )
    .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
    .where(eq(inventoryBalanceTable.workspaceId, workspaceId))
    .groupBy(inventoryBalanceTable.itemId, inventoryBalanceTable.siteId);
  const stock = new Map<string, number>();
  for (const row of stockRows) {
    if (itemFacts.has(row.itemId)) {
      stock.set(pairKey(row.itemId, row.siteId), num(row.available));
    }
  }

  // Item settings: Inventory's numbers, planning's own, the supplier's.
  const [stockSettings, ownSettings, suppliers] = await Promise.all([
    executor
      .select()
      .from(inventoryItemSettingsTable)
      .where(eq(inventoryItemSettingsTable.workspaceId, workspaceId)),
    executor
      .select()
      .from(itemPlanningTable)
      .where(eq(itemPlanningTable.workspaceId, workspaceId)),
    executor
      .select({
        itemId: supplierItemTable.itemId,
        supplierId: supplierItemTable.supplierId,
        factor: supplierItemTable.conversionFactor,
        minOrder: supplierItemTable.minOrderQuantity,
        multiple: supplierItemTable.orderMultiple,
        leadTimeDays: supplierItemTable.leadTimeDays,
        preferred: supplierItemTable.preferred,
      })
      .from(supplierItemTable)
      .where(
        and(
          eq(supplierItemTable.workspaceId, workspaceId),
          eq(supplierItemTable.active, true),
        ),
      )
      .orderBy(
        sql`${supplierItemTable.preferred} desc`,
        asc(supplierItemTable.createdAt),
      ),
  ]);
  const supplierOf = new Map<string, (typeof suppliers)[number]>();
  for (const row of suppliers) {
    if (!supplierOf.has(row.itemId)) supplierOf.set(row.itemId, row);
  }
  const itemSettings = new Map<string, ItemSettings>();
  const stockByPair = new Map(
    stockSettings.map((row) => [pairKey(row.itemId, row.siteId), row]),
  );
  const ownByPair = new Map(
    ownSettings.map((row) => [pairKey(row.itemId, row.siteId), row]),
  );
  const settingPairs = new Set([...stockByPair.keys(), ...ownByPair.keys()]);
  const settingsFor = (itemId: string, siteId: string): ItemSettings => {
    const key = pairKey(itemId, siteId);
    const fromStock = stockByPair.get(key);
    const own = ownByPair.get(key);
    const supplier = supplierOf.get(itemId);
    const factor = supplier ? num(supplier.factor) || 1 : 1;
    const item = itemFacts.get(itemId);
    const buys = item?.supply !== "make";
    return {
      policy: own?.policy ?? "lot_for_lot",
      safetyStock: num(own?.safetyStock),
      reorderPoint: maybe(fromStock?.minQuantity),
      reorderQuantity: maybe(fromStock?.reorderQuantity),
      maxQuantity: maybe(fromStock?.maxQuantity),
      minOrder:
        maybe(own?.minOrderQuantity) ??
        (buys && supplier?.minOrder ? num(supplier.minOrder) * factor : null),
      multiple:
        maybe(own?.orderMultiple) ??
        (buys && supplier?.multiple ? num(supplier.multiple) * factor : null),
      periodWeeks: own?.periodWeeks ?? 1,
      leadTimeDays:
        fromStock?.leadTimeDays ??
        (buys ? supplier?.leadTimeDays : null) ??
        settings.defaultLeadTimeDays,
      timeFenceDays: own?.timeFenceDays ?? settings.timeFenceDays,
      supplierId: buys ? (supplier?.supplierId ?? null) : null,
    };
  };

  const demand: DemandRow[] = [];
  const supply: SupplyRow[] = [];

  // Sales order lines still to ship.
  const sales = await executor
    .select({
      id: salesOrderTable.id,
      lineId: salesOrderLineTable.id,
      number: salesOrderTable.number,
      siteId: salesOrderTable.siteId,
      itemId: salesOrderLineTable.itemId,
      quantity: sql<string>`${salesOrderLineTable.quantity} - ${salesOrderLineTable.shippedQuantity}`,
      day: sql<string | null>`${linePromised}::text`,
    })
    .from(salesOrderLineTable)
    .innerJoin(
      salesOrderTable,
      eq(salesOrderTable.id, salesOrderLineTable.orderId),
    )
    .where(
      and(
        eq(salesOrderTable.workspaceId, workspaceId),
        isOpenOrder,
        lineStillToShip,
        sql`${salesOrderLineTable.itemId} is not null`,
      ),
    );
  // What a supplier ships straight to the customer never needs our stock.
  const dropShipped = await dropShipOutstanding(
    executor,
    sales.map((row) => row.lineId),
  );
  // A line sold with chosen options takes the parts of those options.
  const chosen = await chosenPartsOf(
    executor,
    sales.map((row) => row.lineId),
    (itemId) => itemFacts.has(itemId),
  );
  const withOptions = new Set(
    sales.flatMap((row) => (chosen.has(row.lineId) ? [row.itemId] : [])),
  );
  const inWork = await inWorkOf(
    executor,
    sales.flatMap((row) => (withOptions.has(row.itemId) ? [row.lineId] : [])),
  );
  for (const row of sales) {
    const siteId = siteOf(row.siteId);
    if (!row.itemId || !siteId || !itemFacts.has(row.itemId)) continue;
    const quantity = round6(
      num(row.quantity) - num(dropShipped.get(row.lineId)),
    );
    if (quantity <= 0) continue;
    demand.push({
      itemId: row.itemId,
      siteId,
      day: row.day && row.day > today ? row.day : today,
      quantity,
      source: { type: "sales_order", id: row.id, label: row.number },
      parts: chosen.get(row.lineId),
      inWork: inWork.get(row.lineId),
    });
  }

  // Drafts planning made count as their planned order did.
  const draftOrderIds = plannedRows.flatMap((row) =>
    row.status === "converted" && row.workOrderId ? [row.workOrderId] : [],
  );
  const draftLineIds = plannedRows.flatMap((row) =>
    row.status === "converted" && row.purchaseOrderLineId
      ? [row.purchaseOrderLineId]
      : [],
  );

  const orders = await executor
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      status: workOrderTable.status,
      itemId: workOrderTable.itemId,
      siteId: workOrderTable.siteId,
      quantity: workOrderTable.quantity,
      scrapAllowance: workOrderTable.scrapAllowance,
      received: workOrderTable.receivedQuantity,
      scrapped: workOrderTable.scrappedQuantity,
      completed: workOrderTable.completedQuantity,
      startDate: workOrderTable.startDate,
      dueDate: workOrderTable.dueDate,
    })
    .from(workOrderTable)
    .where(
      and(
        eq(workOrderTable.workspaceId, workspaceId),
        or(
          inArray(workOrderTable.status, [...SUPPLY_ORDER_STATUSES]),
          draftOrderIds.length > 0
            ? and(
                eq(workOrderTable.status, "draft"),
                inArray(workOrderTable.id, draftOrderIds),
              )
            : sql`false`,
        ),
      ),
    );
  for (const order of orders) {
    const siteId = siteOf(order.siteId);
    if (!siteId || !itemFacts.has(order.itemId)) continue;
    const finished = order.status === "completed";
    // Pieces lost within the allowance cost nothing: more were started.
    const good = finished
      ? num(order.completed)
      : Math.min(
          num(order.quantity),
          num(order.quantity) + num(order.scrapAllowance) - num(order.scrapped),
        );
    const left = round6(good - num(order.received));
    const notStarted = order.status === "draft" || order.status === "released";
    if (left > 0) {
      supply.push({
        itemId: order.itemId,
        siteId,
        // Finished pieces only wait to be received.
        day: finished ? today : (order.dueDate ?? today),
        quantity: left,
        source: { type: "work_order", id: order.id, label: order.number },
        movable: !finished,
        cancellable:
          notStarted && num(order.completed) === 0 && num(order.received) === 0,
      });
    }
  }
  // A completed order takes no more material.
  const orderById = new Map(
    orders.flatMap((order) =>
      order.status === "completed" ? [] : [[order.id, order] as const],
    ),
  );
  if (orderById.size > 0) {
    const materials = await executor
      .select({
        orderId: workOrderMaterialTable.workOrderId,
        itemId: workOrderMaterialTable.itemId,
        left: sql<string>`${workOrderMaterialTable.requiredQuantity} - ${workOrderMaterialTable.issuedQuantity}`,
      })
      .from(workOrderMaterialTable)
      .where(
        and(
          eq(workOrderMaterialTable.workspaceId, workspaceId),
          sql`${workOrderMaterialTable.requiredQuantity} > ${workOrderMaterialTable.issuedQuantity}`,
        ),
      );
    for (const row of materials) {
      const order = orderById.get(row.orderId);
      const siteId = order ? siteOf(order.siteId) : null;
      if (!order || !siteId || !itemFacts.has(row.itemId)) continue;
      demand.push({
        itemId: row.itemId,
        siteId,
        day:
          order.startDate && order.startDate > today ? order.startDate : today,
        quantity: num(row.left),
        source: { type: "work_order", id: order.id, label: order.number },
      });
    }
  }

  const purchases = await executor
    .select({
      lineId: purchaseOrderLineTable.id,
      number: purchaseOrderTable.number,
      status: purchaseOrderTable.status,
      itemId: purchaseOrderLineTable.itemId,
      siteId: purchaseOrderTable.shipToSiteId,
      left: sql<string>`(${purchaseOrderLineTable.quantity} - ${purchaseOrderLineTable.receivedQuantity}) * ${purchaseOrderLineTable.conversionFactor}`,
      received: purchaseOrderLineTable.receivedQuantity,
      day: sql<string | null>`${lineDueDate}::text`,
    })
    .from(purchaseOrderLineTable)
    .innerJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
    )
    .where(
      and(
        eq(purchaseOrderLineTable.workspaceId, workspaceId),
        eq(purchaseOrderLineTable.kind, "item"),
        isNull(purchaseOrderLineTable.shortClosedAt),
        // A drop shipment never reaches a site of ours.
        isNull(purchaseOrderLineTable.dropShipSalesOrderLineId),
        sql`${purchaseOrderLineTable.receivedQuantity} < ${purchaseOrderLineTable.quantity}`,
        or(
          inArray(purchaseOrderTable.status, [...SUPPLY_PURCHASE_STATUSES]),
          draftLineIds.length > 0
            ? and(
                eq(purchaseOrderTable.status, "draft"),
                inArray(purchaseOrderLineTable.id, draftLineIds),
              )
            : sql`false`,
        ),
      ),
    );
  for (const row of purchases) {
    const siteId = siteOf(row.siteId);
    if (!row.itemId || !siteId || !itemFacts.has(row.itemId)) continue;
    supply.push({
      itemId: row.itemId,
      siteId,
      day: row.day ?? today,
      quantity: num(row.left),
      source: {
        type: "purchase_order_line",
        id: row.lineId,
        label: row.number,
      },
      movable: true,
      cancellable: num(row.received) === 0,
    });
  }

  const forecastRows = await executor
    .select({
      itemId: demandForecastTable.itemId,
      siteId: demandForecastTable.siteId,
      week: demandForecastTable.week,
      quantity: demandForecastTable.quantity,
    })
    .from(demandForecastTable)
    .where(
      and(
        eq(demandForecastTable.workspaceId, workspaceId),
        sql`${demandForecastTable.week} >= ${addDays(today, -7)}::date`,
      ),
    );
  const forecasts: ForecastRow[] = forecastRows
    .filter((row) => itemFacts.has(row.itemId))
    .map((row) => ({ ...row, quantity: num(row.quantity) }));
  const sold = new Map<string, number>();
  if (forecasts.length > 0) {
    const ordered = await soldByWeek(
      workspaceId,
      {
        from: addDays(today, -7),
        to: addDays(today, settings.horizonWeeks * 7 + 7),
        itemIds: [...new Set(forecasts.map((row) => row.itemId))],
      },
      defaultSiteId,
    );
    for (const [key, quantity] of ordered) sold.set(key, num(quantity));
  }

  // Planned orders people keep: firm ones, and those inside the time fence.
  const kept: KeptOrder[] = [];
  for (const row of plannedRows) {
    if (row.status === "converted" || !itemFacts.has(row.itemId)) continue;
    const fence = settingsFor(row.itemId, row.siteId).timeFenceDays;
    // One whose date has gone by is worked out again, not kept in the past.
    const fenced =
      fence > 0 && row.dueDate >= today && row.dueDate < addDays(today, fence);
    if (row.status === "firm" || fenced || input.keepAllPlanned) {
      kept.push({
        id: row.id,
        itemId: row.itemId,
        siteId: row.siteId,
        kind: row.kind,
        status: row.status === "firm" ? "firm" : "planned",
        quantity: num(row.quantity),
        dueDate: row.dueDate,
        releaseDate: row.releaseDate,
        supplierId: row.supplierId,
      });
    }
  }

  // Settings of every item at every site in play: a part may be needed at a
  // site only because a parent is planned there.
  const sites = new Set<string>([defaultSiteId]);
  for (const row of [...demand, ...supply, ...forecasts, ...kept]) {
    sites.add(row.siteId);
  }
  for (const key of [...stock.keys(), ...settingPairs]) {
    sites.add(key.split("|")[1] ?? defaultSiteId);
  }
  for (const itemId of itemFacts.keys()) {
    for (const siteId of sites) {
      itemSettings.set(pairKey(itemId, siteId), settingsFor(itemId, siteId));
    }
  }

  return {
    facts: {
      ...empty,
      items: itemFacts,
      bom,
      settings: itemSettings,
      stock,
      demand,
      supply,
      forecasts,
      kept,
      sold,
    },
    settings,
    defaultSiteId,
    readAt,
  };
}

function defaultsOf(settings: PlanningSettings): ItemSettings {
  return {
    policy: "lot_for_lot",
    safetyStock: 0,
    reorderPoint: null,
    reorderQuantity: null,
    maxQuantity: null,
    minOrder: null,
    multiple: null,
    periodWeeks: 1,
    leadTimeDays: settings.defaultLeadTimeDays,
    timeFenceDays: settings.timeFenceDays,
    supplierId: null,
  };
}
