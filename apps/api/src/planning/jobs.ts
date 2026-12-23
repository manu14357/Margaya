import { and, eq, sql } from "drizzle-orm";
import db from "../database";
import {
  planningRunTable,
  planningSettingsTable,
  workspaceAppTable,
  workspaceTable,
} from "../database/schema";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { resolveTimezone } from "../utils/zoned-date";
import { runPlanning } from "./run";
import { PLANNING_APP_KEY } from "./types";

// The nightly run, off by default: each workspace that turned it on is
// planned once in its own night, on one instance at a time.

export const PLANNING_NIGHTLY_LEASE = "planning-nightly";
const LEASE_MS = 30 * 60_000;
const NIGHT_HOUR = 3;

export type PlanningJobOutcome = { degraded: boolean; planned: number };

const hourIn = (timezone: string, now: Date) =>
  Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );

/** Runs planning in every workspace where it is night now and the run is on. */
export async function planNightly(
  now = new Date(),
): Promise<PlanningJobOutcome> {
  const rows = await db
    .select({ id: workspaceTable.id, timezone: workspaceTable.timezone })
    .from(planningSettingsTable)
    .innerJoin(
      workspaceTable,
      eq(workspaceTable.id, planningSettingsTable.workspaceId),
    )
    .innerJoin(
      workspaceAppTable,
      and(
        eq(workspaceAppTable.workspaceId, planningSettingsTable.workspaceId),
        eq(workspaceAppTable.appKey, PLANNING_APP_KEY),
        eq(workspaceAppTable.enabled, true),
      ),
    )
    .where(
      and(
        eq(planningSettingsTable.nightlyRun, true),
        // Once a night, even if the hour comes round twice on a clock change.
        sql`not exists (select 1 from ${planningRunTable} where ${planningRunTable.workspaceId} = ${planningSettingsTable.workspaceId} and ${planningRunTable.trigger} = 'nightly' and ${planningRunTable.startedAt} > now() - interval '20 hours')`,
      ),
    )
    .orderBy(workspaceTable.id);
  const outcome: PlanningJobOutcome = { degraded: false, planned: 0 };
  for (const { id, timezone } of rows) {
    if (hourIn(resolveTimezone(timezone), now) !== NIGHT_HOUR) continue;
    try {
      const run = await runPlanning({
        workspaceId: id,
        userId: null,
        trigger: "nightly",
      });
      if (run.status === "done") outcome.planned += 1;
      if (run.status === "failed") outcome.degraded = true;
    } catch {
      // Someone is running it by hand right now: that run is as good.
    }
  }
  return outcome;
}

const nothing = (): PlanningJobOutcome => ({ degraded: false, planned: 0 });

export const runNightlyPlanning = () =>
  withJobLease(PLANNING_NIGHTLY_LEASE, () => planNightly(), nothing, {
    leaseMs: LEASE_MS,
    holdMs: HOURLY_JOB_HOLD_MS,
  });
