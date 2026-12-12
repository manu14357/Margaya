import { eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  costEntryTable,
  projectTable,
  type TimeEntryWorkKind,
  taskTable,
  timeEntryCostTable,
  timeEntryTable,
  workspaceTable,
} from "../database/schema";
import { correctedSeconds } from "../time-entry/corrections";
import { localDateString } from "../utils/zoned-date";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import type { Executor, Transaction } from "./db";
import {
  assertOpen,
  type CostEntryRow,
  emptyChange,
  type LedgerChange,
  postCostEntry,
  reverseCostEntry,
} from "./ledger";
import {
  amountForSeconds,
  isLocked,
  type LabourPosting,
  samePosting,
} from "./money";
import { personRateOn } from "./rates";
import { getCostingSettings } from "./settings";

// Labour cost from time entries. When an entry ends, or a finished entry is
// edited, it is priced at the rate in force on the entry's own day (its
// start, in the workspace time zone), never at today's rate (00 rule 13; the
// reference re-prices edits at today's rate, 20 H-95). A change that alters
// nothing costed posts nothing; a costed change reverses the live row and
// posts a new one. Only while the Costing app is on, or for an entry that
// already has a priced row, so the ledger never goes stale when the app is
// switched off.

type EntryContext = {
  id: string;
  userId: string | null;
  workKind: TimeEntryWorkKind | null;
  /** Time on a work order's operation: its order's ledger prices it. */
  operationId: string | null;
  taskId: string;
  startTime: Date;
  endTime: Date | null;
  /** With its corrections. */
  seconds: number;
  correctsId: string | null;
  billable: boolean;
  projectId: string;
  workspaceId: string;
  timezone: string;
};

async function loadEntry(
  executor: Executor,
  timeEntryId: string,
  forUpdate: boolean,
): Promise<EntryContext | null> {
  const query = executor
    .select({
      id: timeEntryTable.id,
      userId: timeEntryTable.userId,
      workKind: timeEntryTable.workKind,
      operationId: timeEntryTable.operationId,
      taskId: timeEntryTable.taskId,
      startTime: timeEntryTable.startTime,
      endTime: timeEntryTable.endTime,
      seconds: correctedSeconds,
      correctsId: timeEntryTable.correctsId,
      billable: timeEntryTable.billable,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
      timezone: workspaceTable.timezone,
    })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(eq(timeEntryTable.id, timeEntryId))
    .limit(1);
  const [row] = forUpdate
    ? await query.for("update", { of: timeEntryTable })
    : await query;
  return row ?? null;
}

async function loadSnapshot(executor: Executor, timeEntryId: string) {
  const [snapshot] = await executor
    .select()
    .from(timeEntryCostTable)
    .where(eq(timeEntryCostTable.timeEntryId, timeEntryId))
    .limit(1);
  if (!snapshot) return { snapshot: null, live: null };
  const live = snapshot.costEntryId
    ? ((
        await executor
          .select()
          .from(costEntryTable)
          .where(eq(costEntryTable.id, snapshot.costEntryId))
          .limit(1)
      )[0] ?? null)
    : null;
  return { snapshot, live };
}

/** The day an entry belongs to: its start, in the workspace's zone. */
export function entryDay(startTime: Date, timezone: string): string {
  return localDateString(startTime, timezone);
}

/** Whether costing applies to the workspace's time right now. */
export async function costingActive(workspaceId: string): Promise<boolean> {
  return isWorkspaceAppEnabled(workspaceId, "costing");
}

/**
 * Refuses to change or delete a time entry whose day is locked, while
 * costing applies to it (the app is on, or it already has a priced row).
 * Locks the entry row for the rest of the caller's transaction, so two
 * edits can't price it twice. Call before the write.
 */
export async function guardTimeEntryChange(
  tx: Transaction,
  timeEntryId: string,
): Promise<void> {
  const entry = await loadEntry(tx, timeEntryId, true);
  if (!entry) return;
  const { snapshot } = await loadSnapshot(tx, timeEntryId);
  if (!snapshot && !(await costingActive(entry.workspaceId))) return;
  const { lockDate } = await getCostingSettings(entry.workspaceId, tx);
  const day = snapshot?.entryDate ?? entryDay(entry.startTime, entry.timezone);
  assertOpen(day, lockDate);
}

/** Refuses new time on a locked day while the Costing app is on. */
export async function guardNewTime(
  tx: Transaction,
  taskId: string,
  startTime: Date,
): Promise<void> {
  const [row] = await tx
    .select({
      workspaceId: projectTable.workspaceId,
      timezone: workspaceTable.timezone,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!row || !(await costingActive(row.workspaceId))) return;
  const { lockDate } = await getCostingSettings(row.workspaceId, tx);
  assertOpen(entryDay(startTime, row.timezone), lockDate);
}

function postedLabour(row: CostEntryRow | null): LabourPosting | null {
  if (!row) return null;
  return {
    projectId: row.projectId,
    taskId: row.taskId,
    userId: row.userId,
    entryDate: row.entryDate,
    seconds: row.seconds ?? 0,
    rateMinor: row.rateMinor,
    rateId: row.rateId,
    amountMinor: row.amountMinor,
    billable: row.billable,
    billRateMinor: row.billRateMinor,
    billRateId: row.billRateId,
    billAmountMinor: row.billAmountMinor,
  };
}

/**
 * Brings one time entry's ledger rows in line with the entry, inside the
 * caller's transaction. `onLocked: "skip"` is for stopping a timer, which
 * is never refused: time that ends on a locked day is kept but not priced.
 */
export async function syncTimeEntryCost(
  tx: Transaction,
  timeEntryId: string,
  actorId: string | null,
  options: { onLocked?: "refuse" | "skip" } = {},
): Promise<LedgerChange | null> {
  const entry = await loadEntry(tx, timeEntryId, true);
  // A machine is no one's labour: Production prices it at its work center.
  if (!entry || entry.workKind === "machine") return null;
  // A correction has no cost of its own: it is in the cost of its entry.
  if (entry.correctsId) return null;
  const { snapshot, live } = await loadSnapshot(tx, timeEntryId);
  if (!snapshot && !(await costingActive(entry.workspaceId))) return null;

  const { lockDate } = await getCostingSettings(entry.workspaceId, tx);
  const day = entryDay(entry.startTime, entry.timezone);

  // Setup and labour on a work order's operation are priced once, by the
  // order's own ledger at its work center's rate (work-order-cost/time.ts);
  // Costing reads them from there (production-costs.ts). A row priced here
  // before the time moved onto an operation is taken back.
  if (!entry.endTime || entry.operationId) {
    // Running: nothing is priced until it stops.
    if (live) {
      const change = emptyChange(entry.workspaceId);
      await reverseCostEntry(tx, live, actorId, change, lockDate);
      await tx
        .delete(timeEntryCostTable)
        .where(eq(timeEntryCostTable.timeEntryId, timeEntryId));
      return change;
    }
    return null;
  }

  if (isLocked(day, lockDate)) {
    if (options.onLocked === "skip") return null;
    assertOpen(day, lockDate);
  }

  const seconds = Math.max(0, entry.seconds);
  const rate = await personRateOn(tx, {
    workspaceId: entry.workspaceId,
    userId: entry.userId,
    kind: "labour",
    date: day,
  });
  const billRate = entry.billable
    ? await personRateOn(tx, {
        workspaceId: entry.workspaceId,
        userId: entry.userId,
        kind: "bill",
        date: day,
      })
    : null;

  // Billable time with a bill rate but no cost rate still counts what it
  // is worth: a row with no rate and no cost, shown as "No rate", that
  // pricing the project's time fills in once a cost rate covers the day.
  const next: LabourPosting | null =
    rate || billRate
      ? {
          projectId: entry.projectId,
          taskId: entry.taskId,
          userId: entry.userId,
          entryDate: day,
          seconds,
          rateMinor: rate?.rateMinor ?? null,
          rateId: rate?.id ?? null,
          amountMinor: rate ? amountForSeconds(seconds, rate.rateMinor) : 0,
          billable: entry.billable,
          billRateMinor: billRate?.rateMinor ?? null,
          billRateId: billRate?.id ?? null,
          billAmountMinor: billRate
            ? amountForSeconds(seconds, billRate.rateMinor)
            : null,
        }
      : null;

  const posted = postedLabour(live);
  if (samePosting(posted, next) && snapshot?.entryDate === day) return null;

  const change = emptyChange(entry.workspaceId);
  if (live) await reverseCostEntry(tx, live, actorId, change, lockDate);
  const created = next
    ? await postCostEntry(
        tx,
        {
          workspaceId: entry.workspaceId,
          kind: "labour",
          sourceType: "time_entry",
          sourceId: entry.id,
          description: null,
          createdBy: actorId,
          ...next,
        },
        change,
        lockDate,
      )
    : null;

  await tx
    .insert(timeEntryCostTable)
    .values({
      timeEntryId: entry.id,
      workspaceId: entry.workspaceId,
      entryDate: day,
      costEntryId: created?.id ?? null,
    })
    .onConflictDoUpdate({
      target: timeEntryCostTable.timeEntryId,
      set: {
        entryDate: day,
        costEntryId: created?.id ?? null,
        pricedAt: sql`now()`,
      },
    });
  return change;
}

/** Reverses an entry's live row before the entry is deleted. */
export async function reverseTimeEntryCost(
  tx: Transaction,
  timeEntryId: string,
  actorId: string | null,
): Promise<LedgerChange | null> {
  const entry = await loadEntry(tx, timeEntryId, true);
  if (!entry) return null;
  const { live } = await loadSnapshot(tx, timeEntryId);
  if (!live) return null;
  const { lockDate } = await getCostingSettings(entry.workspaceId, tx);
  const change = emptyChange(entry.workspaceId);
  await reverseCostEntry(tx, live, actorId, change, lockDate);
  return change;
}

/**
 * Refuses new time in a project on hold: a timer, or a range that ends after
 * the hold began. Time worked before the hold can still be logged (the
 * reference's stop-work date rule), and stopping a running timer is never
 * refused.
 */
export async function assertProjectTakesTime(
  executor: Executor,
  taskId: string,
  endTime: Date | undefined,
): Promise<void> {
  const [project] = await executor
    .select({ name: projectTable.name, heldAt: projectTable.heldAt })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!project?.heldAt) return;
  if (endTime && endTime.getTime() <= project.heldAt.getTime()) return;
  throw new HTTPException(409, {
    message: `${project.name} is on hold, so it takes no new time. Resume the project to log time again.`,
  });
}
