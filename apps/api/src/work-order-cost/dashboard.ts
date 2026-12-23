import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "../database";
import {
  itemTable,
  productionReasonTable,
  projectTable,
  taskTable,
  timeEntryTable,
  unitTable,
  workCenterTable,
  workOrderCostTable,
  workOrderDependencyTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderStopTable,
  workOrderTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import type { CellValue } from "../task-export/encoders/cell";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { shiftDate } from "../utils/calendar-date";
import {
  getWorkspaceTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
} from "../utils/timezone";
import { dashboardBuckets } from "./dashboard-buckets";

// The production dashboard: what is open, late and finished, what was made
// and lost, where the hours went, and, with cost:read, the cost still in open
// orders. Pieces are counted per unit: metres and pieces are never added, and
// neither are two currencies.

export type DashboardReader = {
  workspaceId: string;
  hiddenProjectIds: readonly string[];
  /** cost:read. */
  costs: boolean;
};

const orders = workOrderTable;
const cost = workOrderCostTable;
const report = workOrderQuantityTable;
const operation = workOrderOperationTable;
const stop = workOrderStopTable;

const SOON_DAYS = 7;
const LATE_ORDERS = 10;
const TOP_REASONS = 10;
const TOP_CENTERS = 10;
const MAX_IN_PROGRESS = 5_000;

const open = sql`${orders.status} in ('released', 'in_progress', 'paused')`;

/** Orders the reader may see, with their task and project joined. */
function visible(reader: DashboardReader) {
  return and(
    eq(orders.workspaceId, reader.workspaceId),
    isNull(taskTable.deletedAt),
    isNull(projectTable.deletedAt),
    notHiddenProject(taskTable.projectId, [...reader.hiddenProjectIds]),
  );
}

export async function productionDashboard(
  reader: DashboardReader,
  input: { days: number },
) {
  const timeZone = await getWorkspaceTimezone(reader.workspaceId);
  const today = todayInTimezone(timeZone);
  const { from, unit, buckets } = dashboardBuckets(today, input.days);
  const since = startOfLocalDayUtc(from, timeZone);
  const mine = visible(reader);
  const soon = shiftDate(today, SOON_DAYS);
  /** The local day or week a moment falls in. */
  const bucketOf = (at: typeof report.recordedAt | typeof orders.completedAt) =>
    sql<string>`to_char(date_trunc(${sql.raw(`'${unit}'`)}, ${at} at time zone ${sql.raw(`'${timeZone.replaceAll("'", "")}'`)}), 'YYYY-MM-DD')`;

  const reversal = alias(workOrderQuantityTable, "reversal");
  const follower = alias(workOrderDependencyTable, "follower");
  const stands = and(
    isNull(report.reversesId),
    notExists(
      db
        .select({ id: reversal.id })
        .from(reversal)
        .where(eq(reversal.reversesId, report.id)),
    ),
  );
  // Good pieces leave the order at the operations nothing comes after; work
  // done again counts with the operation it redoes.
  const leavesOrder = notExists(
    db
      .select({ id: follower.operationId })
      .from(follower)
      .where(
        eq(
          follower.dependsOnId,
          sql`coalesce(${operation.reworkOfId}, ${operation.id})`,
        ),
      ),
  );
  const pieces = sql<string>`trim_scale(sum(${report.quantity}))::text`;
  const completedOn = bucketOf(orders.completedAt);
  const reportedOn = bucketOf(report.recordedAt);
  const onTime = sql`(${orders.dueDate} is null or (${orders.completedAt} at time zone ${timeZone})::date <= ${orders.dueDate})`;

  // What each open order still holds; one that gave it all to stock is out.
  const left = sql<string>`sum(${cost.amount})`;
  const held = db
    .select({ currency: cost.currency, amount: left.as("amount") })
    .from(cost)
    .innerJoin(orders, eq(orders.id, cost.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(mine, sql`${orders.status} not in ('closed', 'cancelled')`))
    .groupBy(orders.id, cost.currency)
    .having(sql`${left} <> 0`)
    .as("held");

  const [
    [counts],
    late,
    finished,
    output,
    scrap,
    hours,
    stops,
    inProgress,
    spent,
  ] = await Promise.all([
    db
      .select({
        draft: sql<number>`count(*) filter (where ${orders.status} = 'draft')::int`,
        open: sql<number>`count(*) filter (where ${open})::int`,
        running: sql<number>`count(*) filter (where ${orders.status} = 'in_progress')::int`,
        late: sql<number>`count(*) filter (where ${open} and ${orders.dueDate} < ${today}::date)::int`,
        dueSoon: sql<number>`count(*) filter (where ${open} and ${orders.dueDate} between ${today}::date and ${soon}::date)::int`,
        toClose: sql<number>`count(*) filter (where ${orders.status} = 'completed')::int`,
      })
      .from(orders)
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(mine),
    db
      .select({
        id: orders.id,
        number: orders.number,
        status: orders.status,
        dueDate: sql<string>`${orders.dueDate}::text`,
        quantity: sql<string>`trim_scale(${orders.quantity})::text`,
        completed: sql<string>`trim_scale(${orders.completedQuantity})::text`,
        item: itemTable.name,
        unit: unitTable.code,
      })
      .from(orders)
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(and(mine, open, sql`${orders.dueDate} < ${today}::date`))
      .orderBy(asc(orders.dueDate), asc(orders.number))
      .limit(LATE_ORDERS + 1),
    db
      .select({
        bucket: completedOn.as("bucket"),
        onTime: sql<number>`count(*) filter (where ${onTime})::int`,
        late: sql<number>`count(*) filter (where not ${onTime})::int`,
      })
      .from(orders)
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          mine,
          inArray(orders.status, ["completed", "closed"]),
          sql`${orders.completedAt} >= ${since.toISOString()}::timestamptz`,
        ),
      )
      .groupBy(sql`bucket`),
    db
      .select({
        bucket: reportedOn.as("bucket"),
        unit: unitTable.code,
        quantity: pieces,
      })
      .from(report)
      .innerJoin(operation, eq(operation.id, report.operationId))
      .innerJoin(orders, eq(orders.id, report.workOrderId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(
        and(
          mine,
          stands,
          eq(report.kind, "good"),
          leavesOrder,
          sql`${report.recordedAt} >= ${since.toISOString()}::timestamptz`,
        ),
      )
      .groupBy(sql`bucket`, unitTable.code),
    db
      .select({
        reasonId: report.reasonId,
        reason: productionReasonTable.name,
        unit: unitTable.code,
        quantity: pieces,
      })
      .from(report)
      .innerJoin(orders, eq(orders.id, report.workOrderId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .leftJoin(
        productionReasonTable,
        eq(productionReasonTable.id, report.reasonId),
      )
      .where(
        and(
          mine,
          stands,
          eq(report.kind, "scrap"),
          sql`${report.recordedAt} >= ${since.toISOString()}::timestamptz`,
        ),
      )
      .groupBy(report.reasonId, productionReasonTable.name, unitTable.code)
      .orderBy(desc(sql`sum(${report.quantity})`)),
    db
      .select({
        workCenterId: workCenterTable.id,
        name: workCenterTable.name,
        labourSeconds: sql<number>`coalesce(sum(${timeEntryTable.duration}) filter (where ${timeEntryTable.workKind} is distinct from 'machine'), 0)::float8`,
        machineSeconds: sql<number>`coalesce(sum(${timeEntryTable.duration}) filter (where ${timeEntryTable.workKind} = 'machine'), 0)::float8`,
      })
      .from(timeEntryTable)
      .innerJoin(operation, eq(operation.id, timeEntryTable.operationId))
      .innerJoin(orders, eq(orders.id, operation.workOrderId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(
        workCenterTable,
        eq(
          workCenterTable.id,
          sql`coalesce(${timeEntryTable.workCenterId}, ${operation.workCenterId})`,
        ),
      )
      .where(
        and(
          mine,
          sql`${timeEntryTable.endTime} is not null`,
          // time_entry keeps UTC without a zone.
          sql`${timeEntryTable.startTime} >= ${since.toISOString()}::timestamptz at time zone 'UTC'`,
        ),
      )
      .groupBy(workCenterTable.id, workCenterTable.name)
      .orderBy(desc(sql`sum(${timeEntryTable.duration})`)),
    // A renamed reason counts with its new name; one that was removed
    // keeps the name it had.
    db
      .select({
        reason: sql<
          string | null
        >`coalesce(${productionReasonTable.name}, ${stop.reasonName})`.as(
          "stop_reason",
        ),
        stops: sql<number>`count(*)::int`,
        seconds:
          sql<number>`sum(extract(epoch from coalesce(${stop.resumedAt}, now()) - ${stop.stoppedAt}))::float8`.as(
            "stop_seconds",
          ),
      })
      .from(stop)
      .innerJoin(operation, eq(operation.id, stop.operationId))
      .innerJoin(orders, eq(orders.id, operation.workOrderId))
      .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .leftJoin(
        productionReasonTable,
        eq(productionReasonTable.id, stop.reasonId),
      )
      .where(
        and(
          mine,
          sql`${stop.stoppedAt} >= ${since.toISOString()}::timestamptz`,
        ),
      )
      .groupBy(sql`stop_reason`)
      .orderBy(sql`stop_seconds desc`),
    reader.costs
      ? db
          .select({
            currency: held.currency,
            amount: sql<string>`trim_scale(sum(${held.amount}))::text`,
            orders: sql<number>`count(*)::int`,
          })
          .from(held)
          .groupBy(held.currency)
          .orderBy(asc(held.currency))
      : null,
    reader.costs
      ? db
          .select({
            currency: cost.currency,
            kind: cost.kind,
            amount: sql<string>`trim_scale(sum(${cost.amount}))::text`,
          })
          .from(cost)
          .innerJoin(orders, eq(orders.id, cost.workOrderId))
          .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
          .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
          .where(and(mine, sql`${cost.entryDate} >= ${from}::date`))
          .groupBy(cost.currency, cost.kind)
          .orderBy(asc(cost.currency))
      : null,
  ]);

  // The most used unit first; a page shows one unit at a time.
  const units = new Map<string, number>();
  for (const row of [...output, ...scrap]) {
    units.set(row.unit, (units.get(row.unit) ?? 0) + 1);
  }
  return {
    today,
    from,
    bucketUnit: unit,
    buckets,
    counts: counts ?? {
      draft: 0,
      open: 0,
      running: 0,
      late: 0,
      dueSoon: 0,
      toClose: 0,
    },
    lateOrders: late.slice(0, LATE_ORDERS),
    moreLateOrders: late.length > LATE_ORDERS,
    finished,
    units: [...units].sort((a, b) => b[1] - a[1]).map(([code]) => code),
    output,
    scrapByReason: topPerUnit(scrap),
    stopsByReason: stops.slice(0, TOP_REASONS),
    hoursByWorkCenter: hours.slice(0, TOP_CENTERS),
    moreWorkCenters: hours.length > TOP_CENTERS,
    costs: inProgress && spent ? { inProgress, byKind: spent } : null,
  };
}

/** The biggest reasons of each unit, not the biggest numbers of all. */
function topPerUnit<Row extends { unit: string }>(rows: readonly Row[]): Row[] {
  const shown = new Map<string, number>();
  return rows.filter((row) => {
    const taken = shown.get(row.unit) ?? 0;
    shown.set(row.unit, taken + 1);
    return taken < TOP_REASONS;
  });
}

/** Orders that still hold cost, the most expensive first. */
export async function workInProgressList(
  reader: Omit<DashboardReader, "costs">,
  input: { limit: number; offset?: number },
) {
  const sumOf = (...kinds: string[]) =>
    sql<string>`trim_scale(coalesce(sum(${cost.amount}) filter (where ${cost.kind} in (${sql.join(
      kinds.map((kind) => sql`${kind}`),
      sql`, `,
    )})), 0))::text`;
  const left = sql`sum(${cost.amount})`;
  return db
    .select({
      id: orders.id,
      number: orders.number,
      status: orders.status,
      item: itemTable.name,
      itemNumber: itemTable.number,
      itemRevision: itemTable.revision,
      unit: unitTable.code,
      quantity: sql<string>`trim_scale(${orders.quantity})::text`,
      completed: sql<string>`trim_scale(${orders.completedQuantity})::text`,
      received: sql<string>`trim_scale(${orders.receivedQuantity})::text`,
      dueDate: orders.dueDate,
      currency: cost.currency,
      labour: sumOf("labour"),
      machine: sumOf("machine"),
      overhead: sumOf("overhead"),
      material: sumOf("material"),
      other: sumOf("other"),
      outside: sumOf("outside"),
      movedToStock: sql<string>`trim_scale(coalesce(-sum(${cost.amount}) filter (where ${cost.kind} = 'output'), 0))::text`,
      inProgress: sql<string>`trim_scale(${left})::text`,
    })
    .from(cost)
    .innerJoin(orders, eq(orders.id, cost.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, orders.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(itemTable, eq(itemTable.id, orders.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        visible({ ...reader, costs: true }),
        sql`${orders.status} not in ('closed', 'cancelled')`,
      ),
    )
    .groupBy(orders.id, itemTable.id, unitTable.code, cost.currency)
    .having(sql`${left} <> 0`)
    .orderBy(asc(cost.currency), desc(left), asc(orders.number))
    .limit(input.limit)
    .offset(input.offset ?? 0);
}

const COLUMNS = [
  "work_order",
  "status",
  "item",
  "item_name",
  "quantity",
  "completed",
  "received",
  "unit",
  "due_date",
  "currency",
  "labour",
  "machine",
  "overhead",
  "material",
  "other",
  "outside",
  "moved_to_stock",
  "in_progress",
] as const;

export async function workInProgressCsv(
  reader: Omit<DashboardReader, "costs">,
): Promise<{ csv: string; rows: number; truncated: boolean }> {
  const found = await workInProgressList(reader, {
    limit: MAX_IN_PROGRESS + 1,
  });
  const truncated = found.length > MAX_IN_PROGRESS;
  const rows = found.slice(0, MAX_IN_PROGRESS);
  let csv = CSV_BOM + csvLine(COLUMNS);
  for (const row of rows) {
    const cells: CellValue[] = [
      row.number,
      row.status,
      [row.itemNumber, row.itemRevision].filter(Boolean).join(" "),
      row.item,
      row.quantity,
      row.completed,
      row.received,
      row.unit,
      row.dueDate ?? "",
      row.currency,
      row.labour,
      row.machine,
      row.overhead,
      row.material,
      row.other,
      row.outside,
      row.movedToStock,
      row.inProgress,
    ];
    csv += csvLine(cells);
  }
  return { csv, rows: rows.length, truncated };
}
