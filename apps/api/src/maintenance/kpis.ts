import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  failureModeTable,
  maintenanceOrderTable,
  maintenanceOrderWorkCenterTable,
  maintenancePlanTable,
  recordEventTable,
  registerItemTable,
  taskTable,
  userTable,
  workCenterTable,
  workspaceTable,
} from "../database/schema";
import { machineStates } from "../machine-signal/states";
import { notHiddenProject } from "../project/visibility";
import { taskColumnJoin, taskGroupSql } from "../task/scope";
import { daySpan, shiftDate } from "../utils/calendar-date";
import {
  resolveTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
} from "../utils/zoned-date";
import { downWorkCenterIds, isAssetDown, openOrderTaskSql } from "./down-state";
import { type DownWindow, downtimeMinutes, downWindowOf } from "./downtime";
import { loadUptime, operatingIntervals, uptimeSource } from "./oee";
import { coveredIn, meanTimeBetweenFailures } from "./oee-math";
import { reportPeriod } from "./report-period";
import { DUE_SOON_DAYS, UNPLANNED_WINDOW_DAYS } from "./types";

// Maintenance KPIs and the scoreboard. Counts only (no costs; maintenance
// cost arrives with Costing at 5+). MTBF reads operating time from oee.ts.
// Every count skips orders in projects the caller
// cannot see.

export type Repair = { start: Date; end: Date };

// Instants in raw SQL are encoded through their column, so a column without
// a time zone (task due dates) compares in UTC like every drizzle write.
const due = (instant: Date) => sql.param(instant, taskTable.dueDate);
const created = (instant: Date) =>
  sql.param(instant, maintenanceOrderTable.createdAt);

/**
 * Pure: mean time to repair in minutes, the total repair time over the
 * number of repairs (a true mean, not a mean of daily means). Null without
 * repairs.
 */
export function meanTimeToRepair(repairs: readonly Repair[]): number | null {
  const valid = repairs.filter((repair) => repair.end >= repair.start);
  if (valid.length === 0) return null;
  const total = valid.reduce(
    (sum, repair) => sum + (repair.end.getTime() - repair.start.getTime()),
    0,
  );
  return Math.round((total / valid.length / 60_000) * 10) / 10;
}

/** Pure: the bucket of a day: the day for periods under 60 days, else its month. */
export function bucketOf(day: string, byMonth: boolean) {
  return byMonth ? day.slice(0, 7) : day;
}

/** Pure: the period of the same length just before [from, to]. */
export function previousPeriod(from: string, to: string) {
  const length = daySpan(from, to) + 1;
  return { from: shiftDate(from, -length), to: shiftDate(from, -1) };
}

async function zoneOf(workspaceId: string) {
  const [row] = await db
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  return resolveTimezone(row?.timezone);
}

function scopeSql(
  workspaceId: string,
  hidden: readonly string[],
  workCenterId?: string,
): SQL | undefined {
  return and(
    eq(maintenanceOrderTable.workspaceId, workspaceId),
    isNull(taskTable.deletedAt),
    notHiddenProject(taskTable.projectId, hidden),
    workCenterId ? touchesWorkCenter(workCenterId) : undefined,
  );
}

function touchesWorkCenter(workCenterId: string): SQL {
  return or(
    eq(maintenanceOrderTable.workCenterId, workCenterId),
    sql`exists (select 1 from ${maintenanceOrderWorkCenterTable}
      where ${maintenanceOrderWorkCenterTable.orderId} = ${maintenanceOrderTable.id}
        and ${maintenanceOrderWorkCenterTable.workCenterId} = ${workCenterId})`,
  ) as SQL;
}

async function periodFigures(
  workspaceId: string,
  hidden: readonly string[],
  range: { from: Date; to: Date },
  workCenterId?: string,
) {
  const [repairs, failures] = await Promise.all([
    db
      .select({
        start: maintenanceOrderTable.actualStart,
        end: maintenanceOrderTable.actualEnd,
      })
      .from(maintenanceOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
      .leftJoin(columnTable, taskColumnJoin)
      .where(
        and(
          scopeSql(workspaceId, hidden, workCenterId),
          eq(maintenanceOrderTable.source, "reactive"),
          sql`${taskGroupSql} = 'completed'`,
          isNotNull(maintenanceOrderTable.actualStart),
          gte(maintenanceOrderTable.actualEnd, range.from),
          lt(maintenanceOrderTable.actualEnd, range.to),
        ),
      ),
    db
      .select({ createdAt: maintenanceOrderTable.createdAt })
      .from(maintenanceOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
      .where(
        and(
          scopeSql(workspaceId, hidden, workCenterId),
          eq(maintenanceOrderTable.source, "reactive"),
          gte(maintenanceOrderTable.createdAt, range.from),
          lt(maintenanceOrderTable.createdAt, range.to),
        ),
      ),
  ]);
  return {
    repairs: repairs
      .filter((row) => row.start && row.end)
      .map((row) => ({ start: row.start as Date, end: row.end as Date })),
    failures: failures.map((row) => row.createdAt),
  };
}

type Span = { from: Date; to: Date };

/**
 * Mean time between failures: the work centers' operating time (oee.ts:
 * machine signals while a machine was heard, else working hours less
 * downtime) over the reactive orders raised on them. Per period, per
 * bucket of the current period, and per work center with its source.
 */
async function mtbfFigures(
  workspaceId: string,
  hidden: readonly string[],
  spans: { current: Span; previous: Span; buckets: (Span & { key: string })[] },
  now: Date,
  workCenterId?: string,
) {
  const whole = { from: spans.previous.from, to: spans.current.to };
  const [centers, failures] = await Promise.all([
    loadUptime(workspaceId, hidden, whole, now, { workCenterId }),
    db
      .select({
        workCenterId: maintenanceOrderTable.workCenterId,
        createdAt: maintenanceOrderTable.createdAt,
      })
      .from(maintenanceOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
      .where(
        and(
          scopeSql(workspaceId, hidden),
          eq(maintenanceOrderTable.source, "reactive"),
          isNotNull(maintenanceOrderTable.workCenterId),
          gte(maintenanceOrderTable.createdAt, whole.from),
          lt(maintenanceOrderTable.createdAt, whole.to),
        ),
      ),
  ]);
  // Worked out once: the buckets only look up their part of it.
  const operatingOf = centers.map((center) => ({
    id: center.id,
    operating: operatingIntervals(center),
  }));
  const inScope = new Set(centers.map((center) => center.id));
  const counted = failures.filter(
    (row) => row.workCenterId && inScope.has(row.workCenterId),
  );
  const figure = (span: Span, only?: string) => {
    const from = span.from.getTime();
    const to = span.to.getTime();
    const operating = operatingOf
      .filter((center) => !only || center.id === only)
      .reduce(
        (sum, center) =>
          sum + Math.round(coveredIn(center.operating, from, to) / 60_000),
        0,
      );
    const count = counted.filter(
      (row) =>
        (!only || row.workCenterId === only) &&
        row.createdAt.getTime() >= from &&
        row.createdAt.getTime() < to,
    ).length;
    return {
      operatingMinutes: operating,
      failures: count,
      mtbfMinutes: meanTimeBetweenFailures(operating, count),
    };
  };
  return {
    current: figure(spans.current),
    previous: figure(spans.previous),
    series: spans.buckets.flatMap((bucket) => {
      const value = figure(bucket).mtbfMinutes;
      return value === null ? [] : [{ period: bucket.key, value }];
    }),
    byWorkCenter: centers
      .map((center) => ({
        id: center.id,
        name: center.name,
        source: uptimeSource(
          center,
          spans.current.from.getTime(),
          spans.current.to.getTime(),
        ),
        ...figure(spans.current, center.id),
      }))
      .filter((row) => row.failures > 0 || row.operatingMinutes > 0)
      .sort(
        (a, b) =>
          (a.mtbfMinutes ?? Number.POSITIVE_INFINITY) -
            (b.mtbfMinutes ?? Number.POSITIVE_INFINITY) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 20),
  };
}

/**
 * The windows in which orders held work centers down, from the orders that
 * can touch `range`: raised before its end and not over before its start.
 */
export async function downWindows(
  workspaceId: string,
  hidden: readonly string[],
  range: { from: Date; to: Date },
  now: Date,
  workCenterId?: string,
): Promise<DownWindow[]> {
  const rows = await db
    .select({
      id: maintenanceOrderTable.id,
      workCenterId: maintenanceOrderTable.workCenterId,
      createdAt: maintenanceOrderTable.createdAt,
      actualStart: maintenanceOrderTable.actualStart,
      actualEnd: maintenanceOrderTable.actualEnd,
      open: sql<boolean>`${openOrderTaskSql}`,
    })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .leftJoin(columnTable, taskColumnJoin)
    .where(
      and(
        scopeSql(workspaceId, hidden, workCenterId),
        eq(maintenanceOrderTable.impact, "down"),
        sql`${taskGroupSql} <> 'cancelled'`,
        or(
          lt(maintenanceOrderTable.createdAt, range.to),
          lt(maintenanceOrderTable.actualStart, range.to),
        ),
        or(openOrderTaskSql, gte(maintenanceOrderTable.actualEnd, range.from)),
      ),
    );
  if (rows.length === 0) return [];
  const extras = await db
    .select({
      orderId: maintenanceOrderWorkCenterTable.orderId,
      workCenterId: maintenanceOrderWorkCenterTable.workCenterId,
    })
    .from(maintenanceOrderWorkCenterTable)
    .where(
      inArray(
        maintenanceOrderWorkCenterTable.orderId,
        rows.map((row) => row.id),
      ),
    );
  return rows.flatMap((row) => {
    const window = downWindowOf(row, now);
    if (!window) return [];
    const ids = new Set(
      extras
        .filter((extra) => extra.orderId === row.id)
        .map((extra) => extra.workCenterId),
    );
    if (row.workCenterId) ids.add(row.workCenterId);
    return [...ids]
      .filter((id) => !workCenterId || id === workCenterId)
      .map((id) => ({ workCenterId: id, ...window }));
  });
}

const sumOf = (minutes: ReadonlyMap<string, number>) =>
  [...minutes.values()].reduce((sum, value) => sum + value, 0);

/** The work centers with the most downtime, most first. */
async function worstDowntime(minutes: ReadonlyMap<string, number>) {
  const top = [...minutes.entries()]
    .filter(([, value]) => value > 0)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 10);
  if (top.length === 0) return [];
  const names = await db
    .select({ id: workCenterTable.id, name: workCenterTable.name })
    .from(workCenterTable)
    .where(
      inArray(
        workCenterTable.id,
        top.map(([id]) => id),
      ),
    );
  const nameOf = new Map(names.map((row) => [row.id, row.name]));
  return top.map(([id, value]) => ({
    id,
    name: nameOf.get(id) ?? "",
    minutes: value,
  }));
}

export async function maintenanceKpis(
  workspaceId: string,
  query: { from?: string; to?: string; workCenterId?: string },
  hidden: readonly string[],
  now = new Date(),
) {
  const tz = await zoneOf(workspaceId);
  const today = todayInTimezone(tz, now);
  const { from, to } = reportPeriod(query, today);
  const previous = previousPeriod(from, to);
  const bounds = (start: string, end: string) => ({
    from: startOfLocalDayUtc(start, tz),
    to: startOfLocalDayUtc(shiftDate(end, 1), tz),
  });
  const buckets = new Map<string, { first: string; last: string }>();
  const monthly = daySpan(from, to) + 1 >= 60;
  for (let day = from; day <= to; day = shiftDate(day, 1)) {
    const key = bucketOf(day, monthly);
    buckets.set(key, { first: buckets.get(key)?.first ?? day, last: day });
  }
  const [windows, current, before, mtbf] = await Promise.all([
    downWindows(
      workspaceId,
      hidden,
      {
        from: bounds(previous.from, previous.to).from,
        to: bounds(from, to).to,
      },
      now,
      query.workCenterId,
    ),
    periodFigures(workspaceId, hidden, bounds(from, to), query.workCenterId),
    periodFigures(
      workspaceId,
      hidden,
      bounds(previous.from, previous.to),
      query.workCenterId,
    ),
    mtbfFigures(
      workspaceId,
      hidden,
      {
        current: bounds(from, to),
        previous: bounds(previous.from, previous.to),
        buckets: [...buckets].map(([key, { first, last }]) => ({
          key,
          ...bounds(first, last),
        })),
      },
      now,
      query.workCenterId,
    ),
  ]);

  const downNow = downtimeMinutes(windows, bounds(from, to));
  const downBefore = downtimeMinutes(
    windows,
    bounds(previous.from, previous.to),
  );
  const byMonth = monthly;
  const localDay = (instant: Date) => todayInTimezone(tz, instant);
  const mttrBuckets = new Map<string, Repair[]>();
  for (const repair of current.repairs) {
    const key = bucketOf(localDay(repair.end), byMonth);
    mttrBuckets.set(key, [...(mttrBuckets.get(key) ?? []), repair]);
  }
  const failureBuckets = new Map<string, number>();
  for (const at of current.failures) {
    const key = bucketOf(localDay(at), byMonth);
    failureBuckets.set(key, (failureBuckets.get(key) ?? 0) + 1);
  }

  const rangeSql = and(
    scopeSql(workspaceId, hidden, query.workCenterId),
    eq(maintenanceOrderTable.source, "reactive"),
    gte(maintenanceOrderTable.createdAt, bounds(from, to).from),
    lt(maintenanceOrderTable.createdAt, bounds(from, to).to),
  );
  const count = sql<number>`count(*)::int`;
  const [worstWorkCenters, worstAssets, failureModes, backlog, open, down] =
    await Promise.all([
      db
        .select({
          id: workCenterTable.id,
          name: workCenterTable.name,
          failures: count,
        })
        .from(maintenanceOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
        .innerJoin(
          workCenterTable,
          eq(workCenterTable.id, maintenanceOrderTable.workCenterId),
        )
        .where(rangeSql)
        .groupBy(workCenterTable.id, workCenterTable.name)
        .orderBy(desc(count), asc(workCenterTable.name))
        .limit(10),
      db
        .select({
          id: registerItemTable.id,
          name: registerItemTable.name,
          code: registerItemTable.code,
          failures: count,
        })
        .from(maintenanceOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
        .innerJoin(
          registerItemTable,
          eq(registerItemTable.id, maintenanceOrderTable.registerItemId),
        )
        .where(rangeSql)
        .groupBy(
          registerItemTable.id,
          registerItemTable.name,
          registerItemTable.code,
        )
        .orderBy(desc(count), asc(registerItemTable.name))
        .limit(10),
      db
        .select({ id: failureModeTable.id, name: failureModeTable.name, count })
        .from(maintenanceOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
        .innerJoin(
          failureModeTable,
          eq(
            failureModeTable.id,
            sql`coalesce(${maintenanceOrderTable.actualFailureModeId}, ${maintenanceOrderTable.suspectedFailureModeId})`,
          ),
        )
        .where(rangeSql)
        .groupBy(failureModeTable.id, failureModeTable.name)
        .orderBy(desc(count), asc(failureModeTable.name))
        .limit(10),
      backlogCounts(workspaceId, hidden, tz, today, query.workCenterId),
      db
        .select({
          total: count,
          reactive: sql<number>`count(*) filter (where ${maintenanceOrderTable.source} = 'reactive')::int`,
          scheduled: sql<number>`count(*) filter (where ${maintenanceOrderTable.source} = 'scheduled')::int`,
        })
        .from(maintenanceOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
        .where(
          and(
            scopeSql(workspaceId, hidden, query.workCenterId),
            openOrderTaskSql,
          ),
        ),
      downWorkCenterIds(
        workspaceId,
        query.workCenterId ? [query.workCenterId] : undefined,
      ),
    ]);

  const figures = (
    data: { repairs: Repair[]; failures: Date[] },
    range: { from: string; to: string },
    down: ReadonlyMap<string, number>,
  ) => ({
    from: range.from,
    to: range.to,
    mttrMinutes: meanTimeToRepair(data.repairs),
    repairs: data.repairs.length,
    failures: data.failures.length,
    downtimeMinutes: sumOf(down),
  });
  return {
    current: {
      ...figures(current, { from, to }, downNow),
      mtbfMinutes: mtbf.current.mtbfMinutes,
      operatingMinutes: mtbf.current.operatingMinutes,
    },
    previous: {
      ...figures(before, previous, downBefore),
      mtbfMinutes: mtbf.previous.mtbfMinutes,
      operatingMinutes: mtbf.previous.operatingMinutes,
    },
    mtbfSeries: mtbf.series,
    mtbfByWorkCenter: mtbf.byWorkCenter,
    mttrSeries: [...mttrBuckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, repairs]) => ({
        period,
        value: meanTimeToRepair(repairs) ?? 0,
      })),
    failureSeries: [...failureBuckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([period, value]) => ({ period, value })),
    worstWorkCenters,
    worstAssets,
    worstDowntime: await worstDowntime(downNow),
    failureModes,
    backlog,
    open: {
      total: open[0]?.total ?? 0,
      reactive: open[0]?.reactive ?? 0,
      scheduled: open[0]?.scheduled ?? 0,
      downWorkCenters: down.size,
    },
  };
}

/** Open preventive orders: overdue, due today and due in the next days. */
async function backlogCounts(
  workspaceId: string,
  hidden: readonly string[],
  tz: string,
  today: string,
  workCenterId?: string,
) {
  const startOfToday = startOfLocalDayUtc(today, tz);
  const startOfTomorrow = startOfLocalDayUtc(shiftDate(today, 1), tz);
  const soonEnd = startOfLocalDayUtc(shiftDate(today, DUE_SOON_DAYS + 1), tz);
  const [row] = await db
    .select({
      overdue: sql<number>`count(*) filter (where ${taskTable.dueDate} < ${due(startOfToday)})::int`,
      dueToday: sql<number>`count(*) filter (where ${taskTable.dueDate} >= ${due(startOfToday)} and ${taskTable.dueDate} < ${due(startOfTomorrow)})::int`,
      dueSoon: sql<number>`count(*) filter (where ${taskTable.dueDate} >= ${due(startOfTomorrow)} and ${taskTable.dueDate} < ${due(soonEnd)})::int`,
    })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .where(
      and(
        scopeSql(workspaceId, hidden, workCenterId),
        eq(maintenanceOrderTable.source, "scheduled"),
        openOrderTaskSql,
      ),
    );
  return {
    overdue: row?.overdue ?? 0,
    dueToday: row?.dueToday ?? 0,
    dueSoon: row?.dueSoon ?? 0,
  };
}

/** Who completed these orders last, from their history. */
async function completersOf(workspaceId: string, orderIds: readonly string[]) {
  if (orderIds.length === 0) return new Map<string, string>();
  const rows = await db
    .selectDistinctOn([recordEventTable.recordId], {
      orderId: recordEventTable.recordId,
      name: userTable.name,
    })
    .from(recordEventTable)
    .innerJoin(userTable, eq(userTable.id, recordEventTable.actorId))
    .where(
      and(
        eq(recordEventTable.workspaceId, workspaceId),
        eq(recordEventTable.recordType, "maintenance_order"),
        inArray(recordEventTable.recordId, [...orderIds]),
        eq(recordEventTable.action, "status_changed"),
        sql`${recordEventTable.changes} -> 'status' ->> 'to' = 'completed'`,
      ),
    )
    .orderBy(recordEventTable.recordId, desc(recordEventTable.createdAt));
  return new Map(rows.map((row) => [row.orderId, row.name]));
}

/**
 * The scoreboard: one row per active work center with its down state,
 * preventive backlog, unplanned count and last completion. Read by the
 * maintenance display, which refreshes every 30 seconds.
 */
export async function maintenanceScoreboard(
  workspaceId: string,
  query: { workCenterId?: string; siteId?: string },
  hidden: readonly string[],
  now = new Date(),
) {
  const tz = await zoneOf(workspaceId);
  const today = todayInTimezone(tz, now);
  const workCenters = await db
    .select({
      id: workCenterTable.id,
      name: workCenterTable.name,
      downSince: workCenterTable.downSince,
    })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        eq(workCenterTable.active, true),
        query.workCenterId
          ? eq(workCenterTable.id, query.workCenterId)
          : undefined,
        query.siteId ? eq(workCenterTable.siteId, query.siteId) : undefined,
      ),
    )
    .orderBy(asc(workCenterTable.name))
    .limit(500);
  const ids = workCenters.map((row) => row.id);
  if (ids.length === 0) return { generatedAt: now, items: [] };
  const startOfToday = startOfLocalDayUtc(today, tz);
  const startOfTomorrow = startOfLocalDayUtc(shiftDate(today, 1), tz);
  const soonEnd = startOfLocalDayUtc(shiftDate(today, DUE_SOON_DAYS + 1), tz);
  const unplannedFrom = startOfLocalDayUtc(
    shiftDate(today, -UNPLANNED_WINDOW_DAYS),
    tz,
  );
  const visible = and(
    eq(maintenanceOrderTable.workspaceId, workspaceId),
    isNull(taskTable.deletedAt),
    notHiddenProject(taskTable.projectId, hidden),
    inArray(maintenanceOrderTable.workCenterId, ids),
  );
  const [down, counts, completions] = await Promise.all([
    downWorkCenterIds(workspaceId, ids),
    db
      .select({
        workCenterId: maintenanceOrderTable.workCenterId,
        overdue: sql<number>`count(*) filter (where ${maintenanceOrderTable.source} = 'scheduled' and ${openOrderTaskSql} and ${taskTable.dueDate} < ${due(startOfToday)})::int`,
        dueToday: sql<number>`count(*) filter (where ${maintenanceOrderTable.source} = 'scheduled' and ${openOrderTaskSql} and ${taskTable.dueDate} >= ${due(startOfToday)} and ${taskTable.dueDate} < ${due(startOfTomorrow)})::int`,
        dueSoon: sql<number>`count(*) filter (where ${maintenanceOrderTable.source} = 'scheduled' and ${openOrderTaskSql} and ${taskTable.dueDate} >= ${due(startOfTomorrow)} and ${taskTable.dueDate} < ${due(soonEnd)})::int`,
        unplanned: sql<number>`count(*) filter (where ${maintenanceOrderTable.source} = 'reactive' and ${maintenanceOrderTable.createdAt} >= ${created(unplannedFrom)})::int`,
      })
      .from(maintenanceOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
      .where(visible)
      .groupBy(maintenanceOrderTable.workCenterId),
    db
      .selectDistinctOn([maintenanceOrderTable.workCenterId], {
        workCenterId: maintenanceOrderTable.workCenterId,
        orderId: maintenanceOrderTable.id,
        number: maintenanceOrderTable.number,
        at: maintenanceOrderTable.actualEnd,
        assigneeName: userTable.name,
      })
      .from(maintenanceOrderTable)
      .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
      .leftJoin(columnTable, taskColumnJoin)
      .leftJoin(userTable, eq(userTable.id, taskTable.userId))
      .where(
        and(
          visible,
          sql`${taskGroupSql} = 'completed'`,
          isNotNull(maintenanceOrderTable.actualEnd),
        ),
      )
      .orderBy(
        maintenanceOrderTable.workCenterId,
        desc(maintenanceOrderTable.actualEnd),
      ),
  ]);
  const machines = await machineStates(workspaceId, ids);
  const countsOf = new Map(counts.map((row) => [row.workCenterId, row]));
  const lastOf = new Map(completions.map((row) => [row.workCenterId, row]));
  const completedBy = await completersOf(
    workspaceId,
    completions.map((row) => row.orderId),
  );
  return {
    generatedAt: now,
    items: workCenters.map((wc) => {
      const c = countsOf.get(wc.id);
      const last = lastOf.get(wc.id);
      const machine = machines.get(wc.id) ?? null;
      // A machine that reports down stops the work center too, with or
      // without an order, as it does in the schedule.
      const machineDown = machine?.state === "down";
      const isDown = down.has(wc.id) || machineDown;
      const overdue = c?.overdue ?? 0;
      return {
        workCenter: { id: wc.id, name: wc.name },
        down: isDown,
        downSince: isDown
          ? (wc.downSince ?? (machineDown ? machine.since : null))
          : null,
        overdue,
        dueToday: c?.dueToday ?? 0,
        dueSoon: c?.dueSoon ?? 0,
        unplanned: c?.unplanned ?? 0,
        lastCompleted: last?.at
          ? {
              number: last.number,
              at: last.at,
              byName:
                completedBy.get(last.orderId) ?? last.assigneeName ?? null,
            }
          : null,
        state: (isDown || overdue > 0 ? "alert" : "good") as "alert" | "good",
        machine,
      };
    }),
  };
}

/**
 * What the maintenance app adds to an asset or work center page: down now,
 * the work center, open orders, the next planned occurrence and MTTR over
 * the last 90 days.
 */
export async function maintenanceSummary(
  workspaceId: string,
  target: { assetId?: string; workCenterId?: string },
  hidden: readonly string[],
  now = new Date(),
) {
  const [wc] = target.workCenterId
    ? await db
        .select({ id: workCenterTable.id, name: workCenterTable.name })
        .from(workCenterTable)
        .where(eq(workCenterTable.id, target.workCenterId))
        .limit(1)
    : target.assetId
      ? await db
          .select({ id: workCenterTable.id, name: workCenterTable.name })
          .from(workCenterTable)
          .where(
            and(
              eq(workCenterTable.workspaceId, workspaceId),
              eq(workCenterTable.registerItemId, target.assetId),
            ),
          )
          .limit(1)
      : [];
  const about = or(
    target.assetId
      ? eq(maintenanceOrderTable.registerItemId, target.assetId)
      : undefined,
    wc ? touchesWorkCenter(wc.id) : undefined,
  );
  if (!about) {
    return {
      down: false,
      workCenter: null,
      openOrders: 0,
      nextPlanned: null,
      mttrMinutes: null,
      downtimeMinutes: 0,
    };
  }
  const tz = await zoneOf(workspaceId);
  const since = startOfLocalDayUtc(
    shiftDate(todayInTimezone(tz, now), -90),
    tz,
  );
  const [windows, open, repairs, plans, downByWc, downByAsset] =
    await Promise.all([
      wc
        ? downWindows(workspaceId, hidden, { from: since, to: now }, now, wc.id)
        : Promise.resolve([]),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(maintenanceOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
        .where(and(scopeSql(workspaceId, hidden), about, openOrderTaskSql)),
      db
        .select({
          start: maintenanceOrderTable.actualStart,
          end: maintenanceOrderTable.actualEnd,
        })
        .from(maintenanceOrderTable)
        .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
        .leftJoin(columnTable, taskColumnJoin)
        .where(
          and(
            scopeSql(workspaceId, hidden),
            about,
            eq(maintenanceOrderTable.source, "reactive"),
            sql`${taskGroupSql} = 'completed'`,
            gte(maintenanceOrderTable.actualEnd, since),
          ),
        ),
      db
        .select({
          planId: maintenancePlanTable.id,
          name: maintenancePlanTable.name,
          date: maintenancePlanTable.nextDueDate,
        })
        .from(maintenancePlanTable)
        .where(
          and(
            eq(maintenancePlanTable.workspaceId, workspaceId),
            eq(maintenancePlanTable.active, true),
            isNotNull(maintenancePlanTable.nextDueDate),
            notHiddenProject(maintenancePlanTable.projectId, hidden, {
              nullable: true,
            }),
            or(
              target.assetId
                ? eq(maintenancePlanTable.registerItemId, target.assetId)
                : undefined,
              wc ? eq(maintenancePlanTable.workCenterId, wc.id) : undefined,
            ),
          ),
        )
        .orderBy(asc(maintenancePlanTable.nextDueDate))
        .limit(1),
      wc
        ? downWorkCenterIds(workspaceId, [wc.id])
        : Promise.resolve(new Set<string>()),
      target.assetId
        ? isAssetDown(workspaceId, target.assetId)
        : Promise.resolve(false),
    ]);
  const next = plans[0];
  return {
    down: downByAsset || (wc ? downByWc.has(wc.id) : false),
    workCenter: wc ?? null,
    openOrders: open[0]?.count ?? 0,
    nextPlanned: next?.date
      ? { planId: next.planId, name: next.name, date: next.date }
      : null,
    mttrMinutes: meanTimeToRepair(
      repairs
        .filter((row) => row.start && row.end)
        .map((row) => ({ start: row.start as Date, end: row.end as Date })),
    ),
    downtimeMinutes: sumOf(downtimeMinutes(windows, { from: since, to: now })),
  };
}
