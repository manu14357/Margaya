import { APP_DEFINITIONS, type AppKey, isAppKey } from "@margaya/apps";
import { and, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import db from "../database";
import {
  inventoryItemSettingsTable,
  machineSourceTable,
  projectTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  qualityIssueTable,
  salesOrderLineTable,
  salesOrderTable,
  taskTable,
  workCenterTable,
  workOrderTable,
} from "../database/schema";
import { heldDownSql } from "../maintenance/down-state";
import { notHiddenProject } from "../project/visibility";
import { workspaceToday } from "../utils/timezone";
import { enabledWorkspaceApps } from "../workspace-app/gate";

// The plant dashboard's numbers: counts only, never an amount, a name or a
// price, so any tile is safe for anyone who may read its app. A tile is null
// while its app is off or the caller may not read it; the web then leaves
// it out. Each count follows the same rule as the list it opens.

export type PlantReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** Whether the caller holds every permission in the map. */
  can: (permissions: Record<string, string[]>) => boolean;
};

type DueCounts = { dueToday: number; late: number };

export type PlantSummary = {
  today: string;
  workOrders: DueCounts | null;
  machinesDown: { count: number } | null;
  stockBelow: { count: number } | null;
  openNcrs: { count: number } | null;
  salesToShip: DueCounts | null;
  deliveriesDue: DueCounts | null;
};

const OPEN_WORK_ORDER = ["draft", "released", "in_progress", "paused"];
const OPEN_SALES_ORDER = ["open", "partly_shipped"];
const OPEN_PURCHASE_ORDER = ["released", "partially_received"];

/** On for the workspace, and readable by the caller (the app's nav right). */
function readable(reader: PlantReader, enabled: ReadonlySet<AppKey>) {
  return (key: AppKey) => {
    if (!enabled.has(key)) return false;
    const right = APP_DEFINITIONS[key].readPermission;
    return right ? reader.can({ [right.resource]: [right.action] }) : true;
  };
}

const dueCounts = (due: unknown, today: string) => ({
  dueToday: sql<number>`count(*) filter (where ${due} = ${today}::date)::int`,
  late: sql<number>`count(*) filter (where ${due} < ${today}::date)::int`,
});

async function workOrders(reader: PlantReader, today: string) {
  const orders = workOrderTable;
  const [row] = await db
    .select(dueCounts(orders.dueDate, today))
    .from(orders)
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(orders.workspaceId, reader.workspaceId),
        inArray(orders.status, OPEN_WORK_ORDER as never[]),
        sql`${orders.dueDate} <= ${today}::date`,
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    );
  return { dueToday: row?.dueToday ?? 0, late: row?.late ?? 0 };
}

/** Work centers down: held by a "down" maintenance order, or a machine's signal. */
async function machinesDown(reader: PlantReader) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, reader.workspaceId),
        eq(workCenterTable.active, true),
        or(
          heldDownSql(workCenterTable.id),
          sql`exists (select 1 from ${machineSourceTable} where ${machineSourceTable.workCenterId} = ${workCenterTable.id} and ${machineSourceTable.active} and ${machineSourceTable.state} = 'down')`,
        ),
      ),
    );
  return { count: row?.count ?? 0 };
}

/** Items below their minimum at some site, as Inventory's "Below minimum" view. */
async function stockBelow(reader: PlantReader) {
  const [row] = await db
    .select({
      count: sql<number>`count(distinct ${inventoryItemSettingsTable.itemId})::int`,
    })
    .from(inventoryItemSettingsTable)
    .where(
      and(
        eq(inventoryItemSettingsTable.workspaceId, reader.workspaceId),
        isNotNull(inventoryItemSettingsTable.belowMinimumSince),
      ),
    );
  return { count: row?.count ?? 0 };
}

async function openNcrs(reader: PlantReader) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(qualityIssueTable)
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .where(
      and(
        eq(qualityIssueTable.workspaceId, reader.workspaceId),
        isNull(qualityIssueTable.closedAt),
        isNull(taskTable.deletedAt),
        notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
      ),
    );
  return { count: row?.count ?? 0 };
}

/** Orders with goods still to send, by the first day one is promised. */
async function salesToShip(reader: PlantReader, today: string) {
  const orders = salesOrderTable;
  const lines = salesOrderLineTable;
  const nextDue = sql`(select min(coalesce(${lines.promisedDate}, ${orders.promisedDate})) from ${lines} where ${lines.orderId} = ${orders.id} and ${lines.kind} <> 'charge' and ${lines.closedShortAt} is null and ${lines.shippedQuantity} < ${lines.quantity})`;
  const [row] = await db
    .select(dueCounts(nextDue, today))
    .from(orders)
    .where(
      and(
        eq(orders.workspaceId, reader.workspaceId),
        inArray(orders.status, OPEN_SALES_ORDER as never[]),
      ),
    );
  return { dueToday: row?.dueToday ?? 0, late: row?.late ?? 0 };
}

/** Purchase orders with goods still to come, by the first day one is due. */
async function deliveriesDue(reader: PlantReader, today: string) {
  const orders = purchaseOrderTable;
  const lines = purchaseOrderLineTable;
  const nextDue = sql`(select min(coalesce(${lines.promisedDate}, ${orders.promisedDate}, ${lines.requiredDate}, ${orders.requiredDate})) from ${lines} where ${lines.orderId} = ${orders.id} and ${lines.shortClosedAt} is null and ${lines.receivedQuantity} < ${lines.quantity})`;
  const [row] = await db
    .select(dueCounts(nextDue, today))
    .from(orders)
    .where(
      and(
        eq(orders.workspaceId, reader.workspaceId),
        inArray(orders.status, OPEN_PURCHASE_ORDER as never[]),
        notHiddenProject(orders.projectId, reader.hiddenProjectIds, {
          nullable: true,
        }),
      ),
    );
  return { dueToday: row?.dueToday ?? 0, late: row?.late ?? 0 };
}

export async function plantSummary(reader: PlantReader): Promise<PlantSummary> {
  const [apps, today] = await Promise.all([
    enabledWorkspaceApps(reader.workspaceId),
    workspaceToday(reader.workspaceId),
  ]);
  const on = readable(reader, new Set(apps.filter(isAppKey)));
  const when = <T>(key: AppKey, read: () => Promise<T>) =>
    on(key) ? read() : Promise.resolve(null);
  const [wo, down, below, ncrs, ship, deliveries] = await Promise.all([
    when("production", () => workOrders(reader, today)),
    when("maintenance", () => machinesDown(reader)),
    when("inventory", () => stockBelow(reader)),
    when("quality", () => openNcrs(reader)),
    when("sales", () => salesToShip(reader, today)),
    when("purchasing", () => deliveriesDue(reader, today)),
  ]);
  return {
    today,
    workOrders: wo,
    machinesDown: down,
    stockBelow: below,
    openNcrs: ncrs,
    salesToShip: ship,
    deliveriesDue: deliveries,
  };
}
