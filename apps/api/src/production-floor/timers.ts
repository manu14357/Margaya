import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  notExists,
  type SQL,
  sql,
} from "drizzle-orm";
import { publishLedgerChange } from "../costing/ledger";
import { syncTimeEntryCost } from "../costing/time-cost";
import {
  projectTable,
  taskTable,
  timeEntryTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishProductionChange } from "../production/platform";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { closingValues } from "../time-entry/timer";
import type { PostingContext, Transaction } from "../utils/posting";
import { postTimeCost, reverseCosts } from "../work-order-cost/ledger";
import { recordStops, type StopReason } from "./stops";

// Time entries of operations. An operation runs while one of its timers
// does, whatever stopped the timer: the floor, the timer in the header, a
// new timer somewhere else. Stopping is never refused.

/** Runs steps collected next to a plain transaction, after its commit. */
export async function runAfterCommit(
  steps: readonly (() => unknown)[],
): Promise<void> {
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      console.error("A step after a time entry change failed", error);
    }
  }
}

/**
 * Locks the orders these time entries are on, before the entries: every
 * floor posting takes its locks in that order, so the two never deadlock.
 */
export async function lockOrdersOfTime(
  tx: Transaction,
  entries: SQL | undefined,
): Promise<void> {
  const orders = await tx
    .selectDistinct({ id: workOrderOperationTable.workOrderId })
    .from(timeEntryTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .where(entries);
  if (orders.length === 0) return;
  await tx
    .select({ id: workOrderTable.id })
    .from(workOrderTable)
    .where(
      inArray(
        workOrderTable.id,
        orders.map(({ id }) => id),
      ),
    )
    .orderBy(workOrderTable.id)
    .for("update");
}

/**
 * The work-order side of time entries that were stopped or edited in this
 * transaction: their cost at the work center's rates, and operations that
 * nobody works on any more become paused. Plain time entries cost one read.
 * `stop`: somebody stopped the work, so what comes to a stop says why; left
 * out for a timer that ends for another cause.
 */
export async function settleOperationTime(
  context: PostingContext,
  input: {
    entryIds: readonly string[];
    userId: string | null;
    stop?: StopReason;
  },
): Promise<void> {
  if (input.entryIds.length === 0) return;
  const { tx } = context;
  const entries = await tx
    .select({
      id: timeEntryTable.id,
      endTime: timeEntryTable.endTime,
      workspaceId: workOrderOperationTable.workspaceId,
      operationId: workOrderOperationTable.id,
    })
    .from(timeEntryTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .where(inArray(timeEntryTable.id, [...input.entryIds]))
    .orderBy(timeEntryTable.id);
  for (const entry of entries) {
    if (!entry.endTime) continue;
    await postTimeCost(context, {
      workspaceId: entry.workspaceId,
      timeEntryId: entry.id,
      userId: input.userId,
    });
  }
  const ends = entries.flatMap((entry) => entry.endTime?.getTime() ?? []);
  await pauseIdleOperations(
    context,
    entries.map((entry) => entry.operationId),
    input.stop && {
      reason: input.stop,
      userId: input.userId,
      at: ends.length > 0 ? new Date(Math.max(...ends)) : new Date(),
    },
  );
}

/** Takes an entry's cost off its order, before the entry is deleted. */
export async function releaseOperationTime(
  context: PostingContext,
  input: { entryId: string; userId: string | null },
): Promise<string | null> {
  const [entry] = await context.tx
    .select({
      operationId: workOrderOperationTable.id,
      workspaceId: workOrderOperationTable.workspaceId,
    })
    .from(timeEntryTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .where(eq(timeEntryTable.id, input.entryId))
    .limit(1);
  if (!entry) return null;
  await reverseCosts(context, {
    workspaceId: entry.workspaceId,
    userId: input.userId,
    sourceType: "time_entry",
    sourceIds: [input.entryId],
  });
  return entry.operationId;
}

/** Operations whose last timer stopped go from running to paused. */
export async function pauseIdleOperations(
  context: PostingContext,
  operationIds: readonly string[],
  stop?: { reason: StopReason; userId: string | null; at: Date },
): Promise<void> {
  const ids = [...new Set(operationIds)].sort();
  if (ids.length === 0) return;
  const { tx } = context;
  const paused = await tx
    .update(workOrderOperationTable)
    .set({ status: "paused" })
    .where(
      and(
        inArray(workOrderOperationTable.id, ids),
        eq(workOrderOperationTable.status, "in_progress"),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(timeEntryTable)
            .where(
              and(
                eq(timeEntryTable.operationId, workOrderOperationTable.id),
                isNull(timeEntryTable.endTime),
              ),
            ),
        ),
      ),
    )
    .returning({
      id: workOrderOperationTable.id,
      workspaceId: workOrderOperationTable.workspaceId,
      workCenterId: workOrderOperationTable.workCenterId,
    });
  if (stop) await recordStops(context, { operations: paused, ...stop });
  const changed = await tx
    .select({
      workspaceId: workOrderOperationTable.workspaceId,
      orderId: workOrderOperationTable.workOrderId,
      operationId: workOrderOperationTable.id,
      workCenterId: workOrderOperationTable.workCenterId,
      projectId: taskTable.projectId,
    })
    .from(workOrderOperationTable)
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderOperationTable.workOrderId),
    )
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .where(inArray(workOrderOperationTable.id, ids));
  for (const row of changed) {
    context.afterCommit(() =>
      publishProductionChange({
        workspaceId: row.workspaceId,
        recordType: WORK_ORDER_RECORD_TYPE,
        recordId: row.orderId,
        projectId: row.projectId,
        operationId: row.operationId,
        workCenterId: row.workCenterId,
      }),
    );
  }
}

type OpenEntry = { id: string; startTime: Date };

/** Closes entries at `at`, prices them and settles their operations. */
export async function closeEntries(
  context: PostingContext,
  entries: readonly OpenEntry[],
  input: { at: Date; userId: string | null; stop?: StopReason },
): Promise<void> {
  for (const entry of entries) {
    await context.tx
      .update(timeEntryTable)
      .set(closingValues(entry.startTime, input.at))
      .where(eq(timeEntryTable.id, entry.id));
  }
  await priceStopped(
    context,
    entries.map((entry) => entry.id),
    input.userId,
    input.stop,
  );
}

/** For entries another helper closed (stopRunningEntries). */
export async function priceStopped(
  context: PostingContext,
  entryIds: readonly string[],
  userId: string | null,
  stop?: StopReason,
): Promise<void> {
  for (const id of entryIds) {
    const change = await syncTimeEntryCost(context.tx, id, userId, {
      onLocked: "skip",
    });
    context.afterCommit(() => publishLedgerChange(change, userId));
  }
  await settleOperationTime(context, { entryIds, userId, stop });
}

function openEntries(tx: Transaction, where: ReturnType<typeof and>) {
  return tx
    .select({ id: timeEntryTable.id, startTime: timeEntryTable.startTime })
    .from(timeEntryTable)
    .where(and(isNull(timeEntryTable.endTime), where))
    .orderBy(timeEntryTable.id)
    .for("update", { of: timeEntryTable });
}

/** Every timer still running at these operations, whoever started it. */
export async function stopOperationTimers(
  context: PostingContext,
  operationIds: readonly string[],
  userId: string | null,
  at = new Date(),
): Promise<number> {
  if (operationIds.length === 0) return 0;
  const running = await openEntries(
    context.tx,
    inArray(timeEntryTable.operationId, [...operationIds]),
  );
  await closeEntries(context, running, { at, userId });
  return running.length;
}

/** Every production timer of an order: it is paused, cancelled or over. */
export async function stopOrderTimers(
  context: PostingContext,
  orderId: string,
  userId: string | null,
): Promise<number> {
  const operations = await context.tx
    .select({ id: workOrderOperationTable.id })
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, orderId));
  return stopOperationTimers(
    context,
    operations.map(({ id }) => id),
    userId,
  );
}

/** The person's running timers on operations of the workspace. */
export async function ownProductionTimers(
  tx: Transaction,
  input: { workspaceId: string; userId: string; operationId?: string },
) {
  return openEntries(
    tx,
    and(
      eq(timeEntryTable.userId, input.userId),
      isNotNull(timeEntryTable.operationId),
      input.operationId
        ? eq(timeEntryTable.operationId, input.operationId)
        : undefined,
      inArray(
        timeEntryTable.taskId,
        tx
          .select({ id: taskTable.id })
          .from(taskTable)
          .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
          .where(eq(projectTable.workspaceId, input.workspaceId)),
      ),
    ),
  );
}

/** What the machine of a work center runs now, if anything. */
export async function machineTimers(tx: Transaction, workCenterId: string) {
  return tx
    .select({
      id: timeEntryTable.id,
      startTime: timeEntryTable.startTime,
      operationId: timeEntryTable.operationId,
    })
    .from(timeEntryTable)
    .where(
      and(
        eq(timeEntryTable.workCenterId, workCenterId),
        eq(timeEntryTable.workKind, "machine"),
        isNull(timeEntryTable.endTime),
      ),
    )
    .orderBy(timeEntryTable.id)
    .for("update", { of: timeEntryTable });
}
