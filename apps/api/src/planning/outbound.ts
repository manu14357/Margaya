import { and, asc, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  inventoryBalanceTable,
  inventoryLocationTable,
  itemTable,
  lotTable,
  salesOrderLineTable,
  salesOrderTable,
  salesOrderWorkTable,
  siteTable,
  unitTable,
  workOrderTable,
} from "../database/schema";
import { dropShipOutstanding } from "../drop-ship/service";
import { availableSumOn } from "../inventory/balances";
import {
  isOpenOrder,
  linePromised,
  lineStillToShip,
} from "../sales-order/queries";
import { workspaceToday } from "../utils/timezone";
import { addDays } from "./dates";
import { hiddenOrders, type PlanningReader } from "./grid";
import { defaultPlanningSite } from "./sites";
import { MAX_ROWS } from "./types";

// What has to leave soon: open sales order lines promised within the next
// days (late ones first), with the stock there is for them and the work
// order making them. Nothing about prices.

export type OutboundState = "ready" | "short" | "making";

const OPEN_WORK = ["draft", "released", "in_progress", "paused"];
const n = (value: number) => (Math.round(value * 1e6) / 1e6).toString();

export async function readOutbound(
  reader: PlanningReader,
  query: { days?: number; siteId?: string },
) {
  const { workspaceId } = reader;
  const today = await workspaceToday(workspaceId);
  const until = addDays(today, query.days ?? 14);
  const defaultSiteId = await defaultPlanningSite(db, workspaceId);
  const rows = await db
    .select({
      lineId: salesOrderLineTable.id,
      orderId: salesOrderTable.id,
      number: salesOrderTable.number,
      customer: customerTable.name,
      siteId: salesOrderTable.siteId,
      itemId: salesOrderLineTable.itemId,
      description: salesOrderLineTable.description,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      unit: unitTable.code,
      left: sql<string>`${salesOrderLineTable.quantity} - ${salesOrderLineTable.shippedQuantity}`,
      promised: sql<string | null>`${linePromised}::text`,
    })
    .from(salesOrderLineTable)
    .innerJoin(
      salesOrderTable,
      eq(salesOrderTable.id, salesOrderLineTable.orderId),
    )
    .innerJoin(customerTable, eq(customerTable.id, salesOrderTable.customerId))
    .leftJoin(itemTable, eq(itemTable.id, salesOrderLineTable.itemId))
    .leftJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        eq(salesOrderTable.workspaceId, workspaceId),
        isOpenOrder,
        lineStillToShip,
        sql`${linePromised} is not null and ${linePromised} <= ${until}`,
        query.siteId
          ? sql`coalesce(${salesOrderTable.siteId}, ${defaultSiteId}) = ${query.siteId}`
          : undefined,
      ),
    )
    .orderBy(
      sql`${linePromised} asc`,
      asc(salesOrderTable.number),
      asc(salesOrderLineTable.position),
    )
    .limit(MAX_ROWS + 1);
  // What a supplier ships straight to the customer does not leave from here.
  const dropShipped = await dropShipOutstanding(
    db,
    rows.map((row) => row.lineId),
  );
  const shown = rows.slice(0, MAX_ROWS).flatMap((row) => {
    const left = Number(row.left) - Number(dropShipped.get(row.lineId) ?? 0);
    return left > 1e-9 ? [{ ...row, left }] : [];
  });
  const itemIds = [
    ...new Set(shown.flatMap((row) => (row.itemId ? [row.itemId] : []))),
  ];
  const lineIds = shown.map((row) => row.lineId);
  const [balances, work, sites] = await Promise.all([
    itemIds.length > 0
      ? db
          .select({
            itemId: inventoryBalanceTable.itemId,
            siteId: inventoryBalanceTable.siteId,
            available: availableSumOn(today),
          })
          .from(inventoryBalanceTable)
          .leftJoin(
            inventoryLocationTable,
            eq(
              inventoryLocationTable.registerItemId,
              inventoryBalanceTable.binId,
            ),
          )
          .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
          .where(
            and(
              eq(inventoryBalanceTable.workspaceId, workspaceId),
              inArray(inventoryBalanceTable.itemId, itemIds),
            ),
          )
          .groupBy(inventoryBalanceTable.itemId, inventoryBalanceTable.siteId)
      : [],
    lineIds.length > 0
      ? db
          .select({
            lineId: salesOrderWorkTable.lineId,
            id: workOrderTable.id,
            number: workOrderTable.number,
            status: workOrderTable.status,
            dueDate: workOrderTable.dueDate,
          })
          .from(salesOrderWorkTable)
          .innerJoin(
            workOrderTable,
            eq(workOrderTable.id, salesOrderWorkTable.workOrderId),
          )
          .where(
            and(
              eq(salesOrderWorkTable.workspaceId, workspaceId),
              inArray(salesOrderWorkTable.lineId, lineIds),
              inArray(workOrderTable.status, OPEN_WORK as never[]),
            ),
          )
      : [],
    db
      .select({ id: siteTable.id, name: siteTable.name })
      .from(siteTable)
      .where(eq(siteTable.workspaceId, workspaceId)),
  ]);
  const hidden = await hiddenOrders(
    reader,
    work.map((one) => one.id),
  );
  const stock = new Map(
    balances.map((row) => [
      `${row.itemId}|${row.siteId}`,
      Number(row.available ?? 0),
    ]),
  );
  const siteName = new Map(sites.map((site) => [site.id, site.name]));
  // Stock goes to the earliest promise first.
  const used = new Map<string, number>();
  return {
    today,
    until,
    lines: shown.map((row) => {
      const siteId = row.siteId ?? defaultSiteId;
      const { left } = row;
      const key = `${row.itemId}|${siteId}`;
      const free = Math.max(0, (stock.get(key) ?? 0) - (used.get(key) ?? 0));
      if (row.itemId)
        used.set(key, (used.get(key) ?? 0) + Math.min(free, left));
      const order = work.find(
        (one) => one.lineId === row.lineId && !hidden.has(one.id),
      );
      const late = (row.promised ?? today) < today;
      const ready = !row.itemId || free + 1e-9 >= left;
      const state: OutboundState = ready ? "ready" : order ? "making" : "short";
      return {
        lineId: row.lineId,
        order: { id: row.orderId, number: row.number },
        customer: row.customer,
        site: siteId ? { id: siteId, name: siteName.get(siteId) ?? "" } : null,
        item: row.itemId
          ? {
              id: row.itemId,
              number: row.itemNumber ?? "",
              name: row.itemName ?? "",
              unit: row.unit ?? "",
            }
          : null,
        description: row.description,
        quantity: n(left),
        available: row.itemId ? n(free) : null,
        promisedDate: row.promised,
        late,
        state,
        workOrder: order
          ? {
              id: order.id,
              number: order.number,
              status: order.status,
              dueDate: order.dueDate,
            }
          : null,
      };
    }),
    more: rows.length > MAX_ROWS,
  };
}
