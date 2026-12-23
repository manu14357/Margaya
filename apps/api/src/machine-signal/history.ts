import { and, asc, desc, eq, gt, isNull, or } from "drizzle-orm";
import db from "../database";
import { machineStateLogTable, siteTable } from "../database/schema";
import type { WorkCenterRow } from "../maintenance/work-centers";
import { getWorkspaceTimezone, resolveTimezone } from "../utils/timezone";
import { historyDays, lastDays, summarize } from "./history-days";
import { listSources } from "./sources";

/** Far more changes than a machine makes in a month; a broken sensor may. */
const MAX_STRETCHES = 20_000;
const MAX_STOPS = 50;

/** Days start at midnight where the machine stands. */
async function timezoneOf(workCenter: WorkCenterRow) {
  const [site] = workCenter.siteId
    ? await db
        .select({ timezone: siteTable.timezone })
        .from(siteTable)
        .where(eq(siteTable.id, workCenter.siteId))
    : [];
  return site?.timezone
    ? resolveTimezone(site.timezone)
    : getWorkspaceTimezone(workCenter.workspaceId);
}

/** What the machine of a work center did over the last days. */
export async function machineHistory(
  workCenter: WorkCenterRow,
  { days: count, manage }: { days: number; manage: boolean },
  now = new Date(),
) {
  const timezone = await timezoneOf(workCenter);
  const days = lastDays(count, timezone, now);
  const from = days[0]?.start ?? now;
  const [sources, newestFirst] = await Promise.all([
    listSources(workCenter.workspaceId, manage, workCenter.id),
    db
      .select({
        state: machineStateLogTable.state,
        startedAt: machineStateLogTable.startedAt,
        endedAt: machineStateLogTable.endedAt,
        note: machineStateLogTable.note,
      })
      .from(machineStateLogTable)
      .where(
        and(
          eq(machineStateLogTable.workCenterId, workCenter.id),
          or(
            isNull(machineStateLogTable.endedAt),
            gt(machineStateLogTable.endedAt, from),
          ),
        ),
      )
      .orderBy(
        desc(machineStateLogTable.startedAt),
        asc(machineStateLogTable.id),
      )
      .limit(MAX_STRETCHES),
  ]);
  const stretches = newestFirst.reverse();
  const stops = stretches.filter(
    ({ state, startedAt, endedAt }) =>
      state === "down" && endedAt?.getTime() !== startedAt.getTime(),
  );
  return {
    timezone,
    // The one that speaks for it now; else the last one that did.
    machine: sources.find(({ active }) => active) ?? sources.at(-1) ?? null,
    days: historyDays(stretches, days, now),
    summary: summarize(stretches, { from, to: now }),
    stops: stops
      .slice(-MAX_STOPS)
      .reverse()
      .map(({ startedAt, endedAt, note }) => ({ startedAt, endedAt, note })),
  };
}
