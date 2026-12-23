import { and, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  machineSourceTable,
  machineStateLogTable,
  machineTimeTable,
  timeEntryTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { isProductionAppOn } from "../production/platform";
import { recordMachineRun } from "../production-floor/machine-run";
import {
  closeEntries,
  lockOrdersOfTime,
  runAfterCommit,
} from "../production-floor/timers";
import type { PostingContext, Transaction } from "../utils/posting";
import {
  loadedOperation,
  type Run,
  runsOf,
  type Span,
  uncovered,
  verdicts,
} from "./runs";
import { lockSource, type MachineSourceRow } from "./source-row";
import { HISTORY_DAYS, RUN_GAP_MS } from "./types";

// Turns a machine's running time into time entries of the operation that is
// loaded on it, or into rows of the review list. It runs after a push and
// every minute, always under the source's lock, and picks up where it left
// off (time_settled_at), so running it twice changes nothing.
//
// The sensor says whether the machine ran; people say who gets the time. A
// timer someone starts at the machine is taken over, and one someone stops
// stays stopped for the rest of that run.

const DAY = 24 * 60 * 60 * 1000;

type Entry = {
  id: string;
  operationId: string | null;
  from: Date;
  to: Date | null;
};

/** Machine time at the work center that is not over before `from`. */
async function machineEntries(
  tx: Transaction,
  workCenterId: string,
  from: Date,
): Promise<Entry[]> {
  return tx
    .select({
      id: timeEntryTable.id,
      operationId: timeEntryTable.operationId,
      from: timeEntryTable.startTime,
      to: timeEntryTable.endTime,
    })
    .from(timeEntryTable)
    .where(
      and(
        eq(timeEntryTable.workCenterId, workCenterId),
        eq(timeEntryTable.workKind, "machine"),
        or(isNull(timeEntryTable.endTime), gt(timeEntryTable.endTime, from)),
      ),
    )
    .orderBy(timeEntryTable.startTime);
}

async function candidatesAt(tx: Transaction, source: MachineSourceRow) {
  const operations = await tx
    .select({
      id: workOrderOperationTable.id,
      status: workOrderOperationTable.status,
      startedAt: workOrderOperationTable.startedAt,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .where(
      and(
        eq(workOrderOperationTable.workCenterId, source.workCenterId),
        inArray(workOrderOperationTable.status, ["in_progress", "paused"]),
        inArray(workOrderTable.status, ["released", "in_progress"]),
      ),
    );
  if (operations.length === 0) return [];
  const open = await tx
    .select({
      operationId: timeEntryTable.operationId,
      from: timeEntryTable.startTime,
    })
    .from(timeEntryTable)
    .where(
      and(
        inArray(
          timeEntryTable.operationId,
          operations.map(({ id }) => id),
        ),
        isNull(timeEntryTable.endTime),
      ),
    )
    .orderBy(timeEntryTable.startTime);
  const last = source.loadedOperationId
    ? await tx
        .select({ workKind: timeEntryTable.workKind })
        .from(timeEntryTable)
        .where(
          and(
            eq(timeEntryTable.operationId, source.loadedOperationId),
            isNotNull(timeEntryTable.endTime),
          ),
        )
        .orderBy(desc(timeEntryTable.endTime))
        .limit(1)
    : [];
  return operations.map((operation) => {
    const timers = open.filter(
      ({ operationId }) => operationId === operation.id,
    );
    return {
      ...operation,
      openSince: timers[0]?.from ?? null,
      lastStart: timers.at(-1)?.from ?? null,
      machineWasLast: last[0]?.workKind === "machine",
    };
  });
}

/** Keeps running time for a person to decide on. */
async function askForReview(
  tx: Transaction,
  source: MachineSourceRow,
  run: Run,
  span: { from: Date; to: Date },
) {
  await tx
    .insert(machineTimeTable)
    .values({
      workspaceId: source.workspaceId,
      stateLogId: run.stateLogId,
      workCenterId: source.workCenterId,
      startedAt: span.from,
      endedAt: span.to,
    })
    .onConflictDoNothing();
}

/** Gives time to an operation; null when its rules refuse it. */
async function give(
  context: PostingContext,
  source: MachineSourceRow,
  operationId: string,
  span: Span,
): Promise<string | null> {
  const steps: (() => unknown)[] = [];
  let timeEntryId: string;
  try {
    ({ timeEntryId } = await context.tx.transaction((tx) =>
      recordMachineRun(
        { tx, afterCommit: (step) => void steps.push(step) },
        {
          workspaceId: source.workspaceId,
          workCenterId: source.workCenterId,
          operationId,
          ...span,
          userId: null,
        },
      ),
    ));
  } catch (error) {
    if (error instanceof HTTPException && error.status < 500) return null;
    throw error;
  }
  for (const step of steps) context.afterCommit(step);
  return timeEntryId;
}

async function closeTimer(context: PostingContext, entry: Entry, at: Date) {
  await lockOrdersOfTime(context.tx, eq(timeEntryTable.id, entry.id));
  const [open] = await context.tx
    .select({ id: timeEntryTable.id, startTime: timeEntryTable.startTime })
    .from(timeEntryTable)
    .where(and(eq(timeEntryTable.id, entry.id), isNull(timeEntryTable.endTime)))
    .for("update");
  if (open) await closeEntries(context, [open], { at, userId: null });
}

/** Stops the timer the signals keep, when they stop deciding about time. */
export async function releaseTimer(
  context: PostingContext,
  source: MachineSourceRow,
  now: Date,
) {
  const id = source.loadedEntryId;
  if (id) {
    await closeTimer(
      context,
      { id, operationId: null, from: now, to: null },
      now,
    );
  }
  await context.tx
    .update(machineSourceTable)
    .set({ loadedEntryId: null, loadedOperationId: null, timeSettledAt: now })
    .where(eq(machineSourceTable.id, source.id));
}

async function settle(
  context: PostingContext,
  source: MachineSourceRow,
  now: Date,
) {
  const { tx } = context;
  if (!source.attributeTime || !(await isProductionAppOn(source.workspaceId))) {
    // Time that passes meanwhile is nobody's question later.
    await releaseTimer(context, source, now);
    return;
  }
  let settled = source.timeSettledAt ?? source.lastSignalAt ?? source.createdAt;
  let loadedId = source.loadedOperationId;
  let entryId = source.loadedEntryId;

  const ours = entryId
    ? (
        await tx
          .select({
            from: timeEntryTable.startTime,
            to: timeEntryTable.endTime,
          })
          .from(timeEntryTable)
          .where(eq(timeEntryTable.id, entryId))
      )[0]
    : undefined;
  if (entryId && (!ours || ours.to)) {
    // Someone stopped or deleted it: they know better what comes next.
    settled = ours?.to ?? now;
    loadedId = null;
    entryId = null;
  }

  const since = ours && entryId ? ours.from : settled;
  const stretches = await tx
    .select({
      id: machineStateLogTable.id,
      state: machineStateLogTable.state,
      startedAt: machineStateLogTable.startedAt,
      endedAt: machineStateLogTable.endedAt,
    })
    .from(machineStateLogTable)
    .where(
      and(
        eq(machineStateLogTable.sourceId, source.id),
        or(
          isNull(machineStateLogTable.endedAt),
          // Far enough back to see whether a run goes on.
          gt(
            machineStateLogTable.endedAt,
            new Date(
              Math.max(
                since.getTime() - 2 * RUN_GAP_MS,
                now.getTime() - HISTORY_DAYS * DAY,
              ),
            ),
          ),
        ),
      ),
    )
    .orderBy(machineStateLogTable.startedAt, machineStateLogTable.createdAt);

  const runs = runsOf(stretches, now);
  for (const run of runs) {
    const over = run.to !== null && !run.pending;
    if (run.to && run.to <= since) continue;
    // What it ran for before this run says who gets its first minutes.
    const keptId = loadedId;
    let entries = await machineEntries(tx, source.workCenterId, run.from);
    const open = entries.find((entry) => entry.to === null);
    if (open) {
      // Ours, or one a person started: either way this run is its.
      entryId = open.id;
      loadedId = open.operationId;
      if (!over || !run.to) continue;
      if (open.from >= run.to) {
        // Started for what comes next.
        entryId = null;
      } else {
        await closeTimer(context, open, run.to);
        entryId = null;
        settled = open.from > settled ? settled : run.to;
        entries = entries.map((entry) =>
          entry.id === open.id ? { ...entry, to: run.to } : entry,
        );
      }
    }
    if (run.pending) continue;
    for (const gap of uncovered(run, entries, settled)) {
      const stopped = new Set(
        entries.flatMap(({ to, operationId }) =>
          to && to > run.from && to <= gap.from ? (operationId ?? []) : [],
        ),
      );
      const candidates = (await candidatesAt(tx, source)).filter(
        ({ id }) => !stopped.has(id),
      );
      const loaded = loadedOperation(candidates, keptId);
      for (const verdict of verdicts(gap, loaded)) {
        const given =
          verdict.kind === "give" && loaded
            ? await give(context, source, loaded.id, verdict)
            : null;
        if (given && loaded) {
          loadedId = loaded.id;
          if (!verdict.to) entryId = given;
        } else if (verdict.to) {
          await askForReview(tx, source, run, { ...verdict, to: verdict.to });
        }
        // Running, and nothing can take it yet: look again in a minute.
        if (verdict.to) settled = verdict.to;
      }
      if (gap.to && gap.to > settled) settled = gap.to;
    }
    if (over && run.to && run.to > settled) settled = run.to;
  }
  // It stands still and the last run is dealt with: nothing to look for
  // until it runs again.
  const last = stretches.at(-1);
  if (
    last &&
    last.state !== "running" &&
    !runs.at(-1)?.pending &&
    last.startedAt > settled
  ) {
    settled = last.startedAt;
  }

  await tx
    .update(machineSourceTable)
    .set({
      loadedOperationId: loadedId,
      loadedEntryId: entryId,
      timeSettledAt: settled,
    })
    .where(eq(machineSourceTable.id, source.id));
}

export async function settleMachineTime(sourceId: string, now = new Date()) {
  const steps: (() => unknown)[] = [];
  await db.transaction(async (tx) => {
    const source = await lockSource(tx, sourceId);
    if (!source) return;
    await settle(
      { tx, afterCommit: (step) => void steps.push(step) },
      source,
      now,
    );
  });
  await runAfterCommit(steps);
}

/** After a push: what it can't settle now, the next minute does. */
export async function settleMachineTimeSafely(sourceId: string, now: Date) {
  try {
    await settleMachineTime(sourceId, now);
  } catch (error) {
    console.error("machines: failed to settle running time", error);
  }
}
