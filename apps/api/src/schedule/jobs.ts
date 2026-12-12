import { and, eq, inArray, sql } from "drizzle-orm";
import db from "../database";
import {
  scheduleOrderTable,
  scheduleRunTable,
  scheduleSettingsTable,
  workOrderTable,
  workspaceAppTable,
  workspaceTable,
} from "../database/schema";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { resolveTimezone } from "../utils/zoned-date";
import type { RunTrigger } from "./codes";
import { LONGEST_WAIT_MS } from "./debounce";
import { PLANNED_STATUSES } from "./load";
import { runPlan } from "./run";
import { SCHEDULING_APP_KEY } from "./types";

// The two safety nets under the plans made after a change, each on one
// instance at a time: every minute, changes whose instance went away before
// it planned; every night, what changed by the passing of time alone.

export const PLAN_WATCH_LEASE = "schedule-watch";
export const PLAN_NIGHTLY_LEASE = "schedule-nightly";
const LEASE_MS = 30 * 60_000;
/** Long enough for the instance that saw the change to plan first. */
const LEFT_BEHIND_MS = LONGEST_WAIT_MS + 60_000;
/** After a plan that failed it waits this long before it tries again. */
const AFTER_FAILURE_MS = 15 * 60_000;
const NIGHT_HOUR = 2;
const WORKSPACES = 200;

export type PlanJobOutcome = { degraded: boolean; planned: number };

/** Workspaces that use the app and let it plan by itself. */
const planning = and(
  eq(workspaceAppTable.appKey, SCHEDULING_APP_KEY),
  eq(workspaceAppTable.enabled, true),
  sql`not exists (select 1 from ${scheduleSettingsTable} where ${scheduleSettingsTable.workspaceId} = ${workspaceAppTable.workspaceId} and not ${scheduleSettingsTable.autoPlan})`,
);

const ms = (value: number) => sql`${value} * interval '1 millisecond'`;

const ranWithin = (age: number, outcomes: readonly string[]) =>
  sql`exists (select 1 from ${scheduleRunTable} where ${scheduleRunTable.workspaceId} = ${workspaceAppTable.workspaceId} and ${inArray(scheduleRunTable.outcome, [...outcomes] as ("done" | "failed" | "running")[])} and ${scheduleRunTable.startedAt} > now() - ${ms(age)})`;

async function planAll(
  workspaceIds: readonly string[],
  trigger: RunTrigger,
): Promise<PlanJobOutcome> {
  const outcome = { degraded: false, planned: 0 };
  for (const workspaceId of workspaceIds) {
    const made = await runPlan({ workspaceId, trigger, userId: null });
    if (made === "done") outcome.planned += 1;
    if (made === "failed") outcome.degraded = true;
  }
  return outcome;
}

/** Plans what was left behind: changes nobody planned, and first plans. */
export async function planLeftBehind(): Promise<PlanJobOutcome> {
  const rows = await db
    .select({ id: workspaceAppTable.workspaceId })
    .from(workspaceAppTable)
    .where(
      and(
        planning,
        sql`(exists (select 1 from ${scheduleOrderTable} where ${scheduleOrderTable.workspaceId} = ${workspaceAppTable.workspaceId} and ${scheduleOrderTable.staleAt} < now() - ${ms(LEFT_BEHIND_MS)})
          or (not exists (select 1 from ${scheduleRunTable} where ${scheduleRunTable.workspaceId} = ${workspaceAppTable.workspaceId} and ${scheduleRunTable.outcome} = 'done')
            and exists (select 1 from ${workOrderTable} where ${workOrderTable.workspaceId} = ${workspaceAppTable.workspaceId} and ${inArray(workOrderTable.status, [...PLANNED_STATUSES])})))`,
        sql`not ${ranWithin(AFTER_FAILURE_MS, ["failed"])}`,
      ),
    )
    .orderBy(workspaceAppTable.workspaceId)
    .limit(WORKSPACES);
  return planAll(
    rows.map(({ id }) => id),
    "change",
  );
}

const hourIn = (timezone: string, now: Date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );

/** Plans every workspace in which it is night now, once. */
export async function planNightly(now = new Date()): Promise<PlanJobOutcome> {
  const rows = await db
    .select({ id: workspaceTable.id, timezone: workspaceTable.timezone })
    .from(workspaceAppTable)
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, workspaceAppTable.workspaceId),
    )
    .where(planning)
    .orderBy(workspaceTable.id);
  return planAll(
    rows
      .filter(
        ({ timezone }) => hourIn(resolveTimezone(timezone), now) === NIGHT_HOUR,
      )
      .map(({ id }) => id),
    "nightly",
  );
}

const nothing = (): PlanJobOutcome => ({ degraded: false, planned: 0 });

export const runPlanWatch = () =>
  withJobLease(PLAN_WATCH_LEASE, planLeftBehind, nothing, LEASE_MS);

export const runNightlyPlans = () =>
  withJobLease(PLAN_NIGHTLY_LEASE, () => planNightly(), nothing, {
    leaseMs: LEASE_MS,
    holdMs: HOURLY_JOB_HOLD_MS,
  });
