import { and, eq, gte } from "drizzle-orm";
import db from "../database";
import { scheduleRunTable } from "../database/schema";
import { loadScheduleSettings } from "./load";
import { runPlan } from "./run";

// Many changes in a short time become one plan: it waits until it has been
// quiet for a moment, but no longer than a while. The marks on the orders are
// in the database, so what an instance forgets on a restart the minute job
// picks up (jobs.ts).

export const QUIET_MS = 15_000;
export const LONGEST_WAIT_MS = 2 * 60_000;

type Waiting = { timer: NodeJS.Timeout; first: number; last: number };
const waiting = new Map<string, Waiting>();

/** Pure: how long to wait from `now` on. */
export function waitFor(now: number, first: number): number {
  return Math.max(0, Math.min(QUIET_MS, first + LONGEST_WAIT_MS - now));
}

export const isPlanWaiting = (workspaceId: string) => waiting.has(workspaceId);

/** Another instance may have planned since; its run counts for both. */
async function plannedSince(workspaceId: string, at: number) {
  const [run] = await db
    .select({ id: scheduleRunTable.id })
    .from(scheduleRunTable)
    .where(
      and(
        eq(scheduleRunTable.workspaceId, workspaceId),
        eq(scheduleRunTable.outcome, "done"),
        gte(scheduleRunTable.startedAt, new Date(at)),
      ),
    )
    .limit(1);
  return run !== undefined;
}

async function fire(workspaceId: string, last: number) {
  const { autoPlan } = await loadScheduleSettings(db, workspaceId);
  if (!autoPlan || (await plannedSince(workspaceId, last))) return;
  const outcome = await runPlan({
    workspaceId,
    trigger: "change",
    userId: null,
  });
  // One was under way that began before the last change.
  if (outcome === "busy") planSoon(workspaceId);
}

export function planSoon(workspaceId: string, now = Date.now()): void {
  const known = waiting.get(workspaceId);
  if (known) clearTimeout(known.timer);
  const first = known?.first ?? now;
  const timer = setTimeout(
    () => {
      waiting.delete(workspaceId);
      fire(workspaceId, now).catch((error) => {
        console.error("schedule: failed to plan after a change", error);
      });
    },
    waitFor(now, first),
  );
  // A plan is no reason to keep a server up that is shutting down.
  timer.unref();
  waiting.set(workspaceId, { timer, first, last: now });
}
