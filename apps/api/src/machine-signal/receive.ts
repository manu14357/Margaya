import { and, eq, isNull } from "drizzle-orm";
import db from "../database";
import {
  machineSignalTable,
  machineSourceTable,
  machineStateLogTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { MAINTENANCE_APP_KEY } from "../maintenance/types";
import type { Transaction } from "../utils/posting";
import { workspaceAppEnabledCondition } from "../workspace-app/gate";
import { settleMachineTimeSafely } from "./settle";
import {
  applySignals,
  type Signal,
  type Stretch,
  timeSignals,
} from "./signals";
import { lockSource, type MachineSourceRow } from "./source-row";
import {
  MACHINE_STATE_EVENT,
  type MachineState,
  type MachineStateChangedEvent,
} from "./types";

// The only writer of machine_state_log and of a source's state. Every write
// locks the source first, so two pushes, or a push and the offline check,
// take turns.

/**
 * The source a key belongs to: one indexed read, the same for a right and a
 * wrong key. A source that is off, or whose workspace turned Maintenance
 * off, is as unknown as a wrong key.
 */
export async function findSourceByKey(keyHash: string) {
  const [source] = await db
    .select({ id: machineSourceTable.id })
    .from(machineSourceTable)
    .where(
      and(
        eq(machineSourceTable.keyHash, keyHash),
        eq(machineSourceTable.active, true),
        workspaceAppEnabledCondition(
          MAINTENANCE_APP_KEY,
          machineSourceTable.workspaceId,
        ),
      ),
    )
    .limit(1);
  return source ?? null;
}

async function openStretch(tx: Transaction, sourceId: string) {
  const [open] = await tx
    .select()
    .from(machineStateLogTable)
    .where(
      and(
        eq(machineStateLogTable.sourceId, sourceId),
        isNull(machineStateLogTable.endedAt),
      ),
    );
  return open ?? null;
}

/** Ends the open stretch where the first new one starts, then adds them. */
async function writeStretches(
  tx: Transaction,
  source: Pick<MachineSourceRow, "id" | "workspaceId" | "workCenterId">,
  stretches: readonly Stretch[],
) {
  const [first] = stretches;
  if (!first) return;
  await endStretch(tx, source.id, first.startedAt);
  await tx.insert(machineStateLogTable).values(
    stretches.map((stretch, index) => ({
      ...stretch,
      workspaceId: source.workspaceId,
      sourceId: source.id,
      workCenterId: source.workCenterId,
      endedAt: stretches[index + 1]?.startedAt ?? null,
    })),
  );
}

async function endStretch(tx: Transaction, sourceId: string, at: Date) {
  await tx
    .update(machineStateLogTable)
    .set({ endedAt: at })
    .where(
      and(
        eq(machineStateLogTable.sourceId, sourceId),
        isNull(machineStateLogTable.endedAt),
      ),
    );
}

export type StateChange = {
  workspaceId: string;
  workCenterId: string;
  state: MachineState;
  previousState: MachineState;
  since: Date;
};

/** After the commit: screens, webhooks and planning hear of the change. */
export async function announceState(change: StateChange | null) {
  if (!change) return;
  const event: MachineStateChangedEvent = {
    ...change,
    since: change.since.toISOString(),
    userId: null,
  };
  await publishEvent(MACHINE_STATE_EVENT, event);
}

const latest = (...dates: (Date | null | undefined)[]) =>
  new Date(Math.max(...dates.map((date) => date?.getTime() ?? 0)));

/** Records what a machine sent. Null: its source was turned off meanwhile. */
export async function receiveSignals(
  sourceId: string,
  signals: readonly Signal[],
  now = new Date(),
) {
  const outcome = await db.transaction(async (tx) => {
    const source = await lockSource(tx, sourceId);
    if (!source?.active) return null;
    const open = await openStretch(tx, sourceId);
    const { timed, refused, repeated } = timeSignals(signals, now);
    // A refused signal may come back with the right time: its id stays free.
    const fresh = timed.length
      ? await tx
          .insert(machineSignalTable)
          .values(
            timed.map(({ id }) => ({
              sourceId,
              signalId: id,
              receivedAt: now,
            })),
          )
          .onConflictDoNothing()
          .returning({ id: machineSignalTable.signalId })
      : [];
    const isFresh = new Set(fresh.map(({ id }) => id));
    const applied = applySignals(
      {
        state: open?.state ?? null,
        floor: latest(
          source.createdAt,
          source.lastSignalAt,
          open ? open.startedAt : source.stateSince,
        ),
      },
      timed.filter(({ id }) => isFresh.has(id)),
    );
    await writeStretches(tx, source, applied.stretches);
    const [problem] = refused;
    const state = applied.state ?? source.state;
    const since = applied.stretches.at(-1)?.startedAt ?? source.stateSince;
    await tx
      .update(machineSourceTable)
      .set({
        state,
        stateSince: since,
        lastSignalAt: applied.lastSignalAt ?? source.lastSignalAt,
        ...(problem
          ? { lastProblem: problem.reason, lastProblemAt: now }
          : applied.accepted > 0 && { lastProblem: null, lastProblemAt: null }),
      })
      .where(eq(machineSourceTable.id, sourceId));
    const change: StateChange | null =
      state !== source.state && since
        ? {
            workspaceId: source.workspaceId,
            workCenterId: source.workCenterId,
            state,
            previousState: source.state,
            since,
          }
        : null;
    return {
      change,
      settles: source.attributeTime || source.loadedEntryId !== null,
      answer: {
        accepted: applied.accepted,
        repeated: repeated + timed.length - fresh.length,
        late: applied.late,
        refused,
        state,
        since,
      },
    };
  });
  if (!outcome) return null;
  await announceState(outcome.change);
  if (outcome.settles) await settleMachineTimeSafely(sourceId, now);
  return outcome.answer;
}

/**
 * Marks a machine that has gone quiet as offline, from its last signal on:
 * what it did after that, nobody knows.
 */
export async function markOffline(sourceId: string, now: Date) {
  const change = await db.transaction(async (tx) => {
    const source = await lockSource(tx, sourceId);
    const quietSince = source?.lastSignalAt;
    if (
      !source?.active ||
      source.state === "offline" ||
      // A fault stands until the machine says it is up again.
      source.state === "down" ||
      !quietSince ||
      now.getTime() - quietSince.getTime() < source.offlineAfterMinutes * 60_000
    ) {
      return null;
    }
    return goOffline(tx, source, quietSince);
  });
  await announceState(change);
  return change;
}

async function goOffline(
  tx: Transaction,
  source: MachineSourceRow,
  at: Date,
): Promise<StateChange> {
  await writeStretches(tx, source, [
    { state: "offline", startedAt: at, note: null },
  ]);
  await tx
    .update(machineSourceTable)
    .set({ state: "offline", stateSince: at })
    .where(eq(machineSourceTable.id, source.id));
  return {
    workspaceId: source.workspaceId,
    workCenterId: source.workCenterId,
    state: "offline",
    previousState: source.state,
    since: at,
  };
}

/** A source that is turned off listens no more: its open stretch ends now. */
export async function stopListening(
  tx: Transaction,
  source: MachineSourceRow,
  now: Date,
): Promise<StateChange | null> {
  const open = await openStretch(tx, source.id);
  const end = latest(now, open?.startedAt);
  if (open) await endStretch(tx, source.id, end);
  await tx
    .update(machineSourceTable)
    .set({ state: "offline", stateSince: end, active: false })
    .where(eq(machineSourceTable.id, source.id));
  if (source.state === "offline") return null;
  return {
    workspaceId: source.workspaceId,
    workCenterId: source.workCenterId,
    state: "offline",
    previousState: source.state,
    since: end,
  };
}
