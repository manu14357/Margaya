import { and, eq, isNotNull, lt, ne, or, sql } from "drizzle-orm";
import db from "../database";
import {
  machineSignalTable,
  machineSourceTable,
  machineStateLogTable,
  machineTimeTable,
} from "../database/schema";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import { withJobLease } from "../scheduler/leader-lock";
import { workspaceAppEnabledCondition } from "../workspace-app/gate";
import { markOffline } from "./receive";
import { requestMaintenance } from "./requests";
import { settleMachineTime } from "./settle";
import { HISTORY_DAYS, REVIEW_DAYS, SIGNAL_WINDOW_MS } from "./types";

// Every minute: machines that went quiet, running time that has waited, and
// faults that last too long. A fault outlasts silence: a machine that went
// down stays down until it reports running or idle again. Once a day: what is too old to keep. One
// instance at a time, by lease; each source is checked again under its lock,
// so a second run changes nothing.

export const MACHINE_WATCH_LEASE = "machine-watch";
export const MACHINE_CLEANUP_LEASE = "machine-cleanup";
const LEASE_MS = 5 * 60 * 1000;
const BUDGET_MS = 45 * 1000;
const DAY = 24 * 60 * 60 * 1000;

export async function watchMachines(now = new Date()) {
  const startedAt = Date.now();
  const outcome = { degraded: false, offline: 0, requests: 0 };
  // The app being off stops the signals, so its machines go offline too.
  const sources = await db
    .select({
      id: machineSourceTable.id,
      quiet: sql<boolean>`${machineSourceTable.state} not in ('offline', 'down') and ${machineSourceTable.lastSignalAt} <= ${now.toISOString()}::timestamp - make_interval(mins => ${machineSourceTable.offlineAfterMinutes})`,
      settles: sql<boolean>`(${machineSourceTable.attributeTime} and (${machineSourceTable.state} <> 'offline' or ${machineSourceTable.timeSettledAt} is null or ${machineSourceTable.timeSettledAt} < ${machineSourceTable.stateSince})) or ${machineSourceTable.loadedEntryId} is not null`,
      faulty: sql<boolean>`${machineSourceTable.state} = 'down' and ${machineSourceTable.requestAfterMinutes} is not null and ${workspaceAppEnabledCondition(MAINTENANCE_APP_KEY, machineSourceTable.workspaceId)}`,
    })
    .from(machineSourceTable)
    .where(
      and(
        eq(machineSourceTable.active, true),
        or(
          ne(machineSourceTable.state, "offline"),
          machineSourceTable.attributeTime,
          isNotNull(machineSourceTable.loadedEntryId),
        ),
      ),
    )
    .orderBy(machineSourceTable.lastSignalAt);
  for (const source of sources) {
    if (Date.now() - startedAt > BUDGET_MS) {
      outcome.degraded = true;
      break;
    }
    try {
      const wentOffline =
        source.quiet && (await markOffline(source.id, now)) !== null;
      if (wentOffline) outcome.offline += 1;
      if (source.settles || wentOffline) {
        await settleMachineTime(source.id, now);
      }
      if (
        source.faulty &&
        !wentOffline &&
        (await requestMaintenance(source.id, now))
      ) {
        outcome.requests += 1;
      }
    } catch (error) {
      console.error(`machines: source ${source.id} failed`, error);
      outcome.degraded = true;
    }
  }
  return outcome;
}

export const runMachineWatch = () =>
  withJobLease(
    MACHINE_WATCH_LEASE,
    () => watchMachines(),
    () => ({ degraded: false, offline: 0, requests: 0 }),
    LEASE_MS,
  );

const before = (now: Date, days: number) =>
  new Date(now.getTime() - days * DAY);

/** Forgets signal ids, old history and questions nobody answered. */
export async function cleanUpMachines(now = new Date()) {
  // A repeat of a signal this old is refused by its time.
  await db
    .delete(machineSignalTable)
    .where(
      lt(
        machineSignalTable.receivedAt,
        new Date(now.getTime() - SIGNAL_WINDOW_MS - DAY),
      ),
    );
  await db
    .update(machineTimeTable)
    .set({ status: "expired", decidedAt: now })
    .where(
      and(
        eq(machineTimeTable.status, "open"),
        lt(machineTimeTable.updatedAt, before(now, REVIEW_DAYS)),
      ),
    );
  // Takes the review rows of those stretches along; booked time stays.
  await db
    .delete(machineStateLogTable)
    .where(lt(machineStateLogTable.endedAt, before(now, HISTORY_DAYS)));
}

export const runMachineCleanup = () =>
  withJobLease(
    MACHINE_CLEANUP_LEASE,
    () => cleanUpMachines(),
    () => undefined,
    LEASE_MS,
  );
