import { and, eq, isNull, lte, sql } from "drizzle-orm";
import db from "../database";
import {
  costEntryTable,
  expenseTable,
  projectTable,
  taskTable,
  timeEntryTable,
  workspaceTable,
} from "../database/schema";
import { notMachineTime } from "../time-entry/machine-time";
import { assertPreflight, type PostingProblem } from "../utils/posting";
import { assertLockDateNotFuture, getCostingSettings } from "./settings";

// Moving the lock date forward freezes everything dated up to it. Before it
// moves, the caller is shown what would be locked and what still needs
// attention, through the shared warn-and-acknowledge contract
// (utils/posting): the move goes ahead once every warning code is
// acknowledged.

export async function lockWarnings(
  workspaceId: string,
  date: string,
): Promise<PostingProblem[]> {
  const [timers] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        isNull(timeEntryTable.endTime),
        notMachineTime,
        sql`(${timeEntryTable.startTime} at time zone 'UTC' at time zone ${workspaceTable.timezone})::date <= ${date}::date`,
      ),
    );
  const [pending] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(expenseTable)
    .where(
      and(
        eq(expenseTable.workspaceId, workspaceId),
        eq(expenseTable.status, "submitted"),
        lte(expenseTable.entryDate, date),
      ),
    );

  const warnings: PostingProblem[] = [];
  if (timers && timers.count > 0) {
    warnings.push({
      code: "running_timers",
      severity: "warn",
      values: { count: timers.count, date },
      message: `${timers.count} running timer(s) started on or before ${date}. When they stop, their time is kept but not costed.`,
    });
  }
  if (pending && pending.count > 0) {
    warnings.push({
      code: "pending_expenses",
      severity: "warn",
      values: { count: pending.count, date },
      message: `${pending.count} expense(s) dated on or before ${date} still wait for a decision. Once locked they can only be rejected or withdrawn.`,
    });
  }
  return warnings;
}

export async function lockPreview(workspaceId: string, date: string) {
  const { lockDate } = await getCostingSettings(workspaceId);
  const [entries] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(costEntryTable)
    .where(
      and(
        eq(costEntryTable.workspaceId, workspaceId),
        lte(costEntryTable.entryDate, date),
      ),
    );
  return {
    date,
    currentLockDate: lockDate,
    costEntries: entries?.count ?? 0,
    warnings: await lockWarnings(workspaceId, date),
  };
}

/**
 * Refuses a future lock date (400), then a lock move with unacknowledged
 * warnings (409, or 422 for a block, as JSON problems). Moving the lock back (or clearing it) locks nothing
 * new and passes.
 */
export async function assertLockMoveAcknowledged(
  workspaceId: string,
  next: string | null,
  acknowledged: readonly string[] = [],
) {
  const { lockDate } = await getCostingSettings(workspaceId);
  if (next === null || (lockDate !== null && next <= lockDate)) return;
  // An invalid date is refused (400) before any warning is worth acknowledging.
  await assertLockDateNotFuture(workspaceId, next);
  assertPreflight(await lockWarnings(workspaceId, next), acknowledged);
}
