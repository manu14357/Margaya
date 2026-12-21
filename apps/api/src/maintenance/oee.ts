import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { workCenterWindows } from "../calendar/service";
import db from "../database";
import {
  machineStateLogTable,
  projectTable,
  taskTable,
  workCenterTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderStopTable,
  workOrderTable,
} from "../database/schema";
import { PRODUCTION_APP_KEY } from "../production/types";
import { notHiddenProject } from "../project/visibility";
import { shiftDate } from "../utils/calendar-date";
import { getWorkspaceTimezone } from "../utils/timezone";
import {
  resolveTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
} from "../utils/zoned-date";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { downWindows } from "./kpis";
import {
  clip,
  coveredMs,
  type Interval,
  mergeIntervals,
  type OeeInput,
  oeeOf,
  overlapMs,
  subtractIntervals,
  sumOeeInputs,
} from "./oee-math";
import { reportPeriod } from "./report-period";

// Where uptime comes from, for MTBF (kpis.ts) and OEE (here). While a work
// center's machine was heard (running, idle or down) its signals tell. Silence
// says nothing about it (offline, or before it was connected), as in the
// machine's own history (machine-signal/history-days.ts), so for that time the
// calendar stands in: working hours less the time maintenance orders held it
// down and, for OEE, the stops production recorded. Each figure says which
// source its own period used: the machine, the calendar, or both ("mixed").

export type UptimeSource = "machine" | "calendar" | "mixed";

export type CenterUptime = {
  id: string;
  name: string;
  /** Working hours by the calendar, cut to the range and to now. */
  planned: Interval[];
  /** Stretches the machine was heard, whatever it said. */
  heard: Interval[];
  /** Of those, the ones it was running. */
  running: Interval[];
  /** Held down by maintenance orders with impact down. */
  down: Interval[];
  /** Operations stopped on it (production's stop reasons). */
  stops: Interval[];
};

const MINUTE = 60_000;
const minutes = (ms: number) => Math.round(ms / MINUTE);

/** Active work centers in scope; a named one also when inactive. */
async function centersInScope(
  workspaceId: string,
  scope: { workCenterId?: string; siteId?: string },
) {
  return db
    .select({ id: workCenterTable.id, name: workCenterTable.name })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        scope.workCenterId
          ? eq(workCenterTable.id, scope.workCenterId)
          : eq(workCenterTable.active, true),
        scope.siteId ? eq(workCenterTable.siteId, scope.siteId) : undefined,
      ),
    )
    .orderBy(asc(workCenterTable.name), asc(workCenterTable.id));
}

/** Everything uptime needs for the work centers in scope over `range`. */
export async function loadUptime(
  workspaceId: string,
  hidden: readonly string[],
  range: { from: Date; to: Date },
  now: Date,
  scope: { workCenterId?: string; siteId?: string } = {},
): Promise<CenterUptime[]> {
  const centers = await centersInScope(workspaceId, scope);
  if (centers.length === 0) return [];
  const ids = centers.map((center) => center.id);
  const from = range.from.getTime();
  const until = Math.min(range.to.getTime(), now.getTime());
  if (until <= from) {
    return centers.map((center) => ({
      ...center,
      planned: [],
      heard: [],
      running: [],
      down: [],
      stops: [],
    }));
  }
  const [windows, downs, logged, stops] = await Promise.all([
    workCenterWindows(db, {
      workspaceId,
      workCenterIds: ids,
      from: range.from,
      to: new Date(until),
    }),
    downWindows(workspaceId, hidden, range, now, scope.workCenterId),
    db
      .select({
        workCenterId: machineStateLogTable.workCenterId,
        state: machineStateLogTable.state,
        startedAt: machineStateLogTable.startedAt,
        endedAt: machineStateLogTable.endedAt,
      })
      .from(machineStateLogTable)
      .where(
        and(
          eq(machineStateLogTable.workspaceId, workspaceId),
          inArray(machineStateLogTable.workCenterId, ids),
          lt(machineStateLogTable.startedAt, new Date(until)),
          or(
            isNull(machineStateLogTable.endedAt),
            gt(machineStateLogTable.endedAt, range.from),
          ),
        ),
      ),
    db
      .select({
        workCenterId: workOrderStopTable.workCenterId,
        stoppedAt: workOrderStopTable.stoppedAt,
        resumedAt: workOrderStopTable.resumedAt,
      })
      .from(workOrderStopTable)
      .innerJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.id, workOrderStopTable.operationId),
      )
      .innerJoin(
        workOrderTable,
        eq(workOrderTable.id, workOrderOperationTable.workOrderId),
      )
      .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
      .where(
        and(
          eq(workOrderStopTable.workspaceId, workspaceId),
          inArray(workOrderStopTable.workCenterId, ids),
          lt(workOrderStopTable.stoppedAt, new Date(until)),
          or(
            isNull(workOrderStopTable.resumedAt),
            gt(workOrderStopTable.resumedAt, range.from),
          ),
          isNull(taskTable.deletedAt),
          notHiddenProject(taskTable.projectId, hidden),
        ),
      ),
  ]);
  return centers.map((center) => {
    const mine = logged.filter((row) => row.workCenterId === center.id);
    const toInterval = (start: Date, end: Date | null) => ({
      start: start.getTime(),
      end: end?.getTime() ?? now.getTime(),
    });
    return {
      ...center,
      planned: clip(
        (windows.get(center.id) ?? []).map((window) =>
          toInterval(window.start, window.end),
        ),
        from,
        until,
      ),
      heard: clip(
        mine
          .filter((row) => row.state !== "offline")
          .map((row) => toInterval(row.startedAt, row.endedAt)),
        from,
        until,
      ),
      running: clip(
        mine
          .filter((row) => row.state === "running")
          .map((row) => toInterval(row.startedAt, row.endedAt)),
        from,
        until,
      ),
      down: clip(
        downs
          .filter((window) => window.workCenterId === center.id)
          .map((window) => toInterval(window.start, window.end)),
        from,
        until,
      ),
      stops: clip(
        stops
          .filter((row) => row.workCenterId === center.id)
          .map((row) => toInterval(row.stoppedAt, row.resumedAt)),
        from,
        until,
      ),
    };
  });
}

/** When it ran: as the machine said, and by the calendar while it was silent. */
function operating(
  center: CenterUptime,
  stopped: readonly Interval[],
): Interval[] {
  return mergeIntervals([
    ...center.running,
    ...subtractIntervals(center.planned, [...center.heard, ...stopped]),
  ]);
}

/** When a work center was in operation, for MTBF: merged, oldest first. */
export const operatingIntervals = (center: CenterUptime) =>
  operating(center, center.down);

/** What told the running time of [from, to). */
export function uptimeSource(
  center: Pick<CenterUptime, "planned" | "heard">,
  from = Number.NEGATIVE_INFINITY,
  to = Number.POSITIVE_INFINITY,
): UptimeSource {
  const heard = clip(center.heard, from, to);
  if (heard.length === 0) return "calendar";
  const silent = subtractIntervals(clip(center.planned, from, to), heard);
  return minutes(coveredMs(silent)) > 0 ? "mixed" : "machine";
}

/** Planned and running minutes for OEE. */
export function availabilityMinutes(center: CenterUptime) {
  const ran = operating(center, [...center.down, ...center.stops]);
  return {
    plannedMinutes: minutes(coveredMs(center.planned)),
    runningMinutes: minutes(overlapMs(ran, center.planned)),
    producingMinutes: minutes(coveredMs(ran)),
    downMinutes: minutes(overlapMs(center.down, center.planned)),
    stopMinutes: minutes(overlapMs(center.stops, center.planned)),
  };
}

/** Good and scrapped pieces reported per work center, and their run time. */
async function reportedPieces(
  workspaceId: string,
  hidden: readonly string[],
  ids: readonly string[],
  range: { from: Date; to: Date },
) {
  if (ids.length === 0) return new Map<string, Pieces>();
  const report = workOrderQuantityTable;
  const operation = workOrderOperationTable;
  const reversal = alias(workOrderQuantityTable, "reversal");
  const rows = await db
    .select({
      workCenterId: operation.workCenterId,
      good: sql<string>`coalesce(sum(${report.quantity}) filter (where ${report.kind} = 'good'), 0)::text`,
      scrap: sql<string>`coalesce(sum(${report.quantity}) filter (where ${report.kind} = 'scrap'), 0)::text`,
      ideal: sql<string>`coalesce(sum(${report.quantity} * ${operation.runMinutes}) filter (where ${report.kind} in ('good', 'scrap')), 0)::text`,
    })
    .from(report)
    .innerJoin(operation, eq(operation.id, report.operationId))
    .innerJoin(workOrderTable, eq(workOrderTable.id, report.workOrderId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .leftJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(report.workspaceId, workspaceId),
        inArray(operation.workCenterId, [...ids]),
        sql`${report.recordedAt} >= ${sql.param(range.from, report.recordedAt)}`,
        lt(report.recordedAt, range.to),
        isNull(report.reversesId),
        notExists(
          db
            .select({ id: reversal.id })
            .from(reversal)
            .where(eq(reversal.reversesId, report.id)),
        ),
        isNull(taskTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(taskTable.projectId, hidden),
      ),
    )
    .groupBy(operation.workCenterId);
  return new Map(
    rows.flatMap((row) =>
      row.workCenterId
        ? [
            [
              row.workCenterId,
              {
                good: Number(row.good),
                scrap: Number(row.scrap),
                ideal: Number(row.ideal),
              },
            ] as const,
          ]
        : [],
    ),
  );
}

type Pieces = { good: number; scrap: number; ideal: number };

export type OeeQuery = {
  from?: string;
  to?: string;
  workCenterId?: string;
  siteId?: string;
};

/** OEE per work center and for all of them, over a period of days. */
export async function maintenanceOee(
  workspaceId: string,
  query: OeeQuery,
  hidden: readonly string[],
  now = new Date(),
) {
  const tz = resolveTimezone(await getWorkspaceTimezone(workspaceId));
  const today = todayInTimezone(tz, now);
  const { from, to } = reportPeriod(query, today);
  const range = {
    from: startOfLocalDayUtc(from, tz),
    to: startOfLocalDayUtc(shiftDate(to, 1), tz),
  };
  const [centers, productionOn] = await Promise.all([
    loadUptime(workspaceId, hidden, range, now, query),
    isWorkspaceAppEnabled(workspaceId, PRODUCTION_APP_KEY),
  ]);
  const pieces = productionOn
    ? await reportedPieces(
        workspaceId,
        hidden,
        centers.map((center) => center.id),
        range,
      )
    : new Map<string, Pieces>();

  const rows = centers.map((center) => {
    const { producingMinutes, ...time } = availabilityMinutes(center);
    const counted = pieces.get(center.id);
    const input: OeeInput = {
      plannedMinutes: time.plannedMinutes,
      runningMinutes: time.runningMinutes,
      producingMinutes,
      idealMinutes: productionOn ? (counted?.ideal ?? 0) : null,
      good: productionOn ? (counted?.good ?? 0) : null,
      scrap: productionOn ? (counted?.scrap ?? 0) : null,
    };
    return {
      id: center.id,
      name: center.name,
      source: uptimeSource(center),
      ...time,
      good: input.good,
      scrap: input.scrap,
      ...oeeOf(input),
      input,
    };
  });
  const totalInput = sumOeeInputs(rows.map((row) => row.input));
  return {
    from,
    to,
    productionOn,
    total: {
      plannedMinutes: totalInput.plannedMinutes,
      runningMinutes: totalInput.runningMinutes,
      good: totalInput.good,
      scrap: totalInput.scrap,
      ...oeeOf(totalInput),
    },
    workCenters: rows.map(({ input: _input, ...row }) => row),
  };
}
