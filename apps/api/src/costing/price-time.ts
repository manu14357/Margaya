import { and, asc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import db from "../database";
import {
  costEntryTable,
  taskTable,
  timeEntryCostTable,
  timeEntryTable,
} from "../database/schema";
import { notCorrection } from "../time-entry/corrections";
import { notMachineTime } from "../time-entry/machine-time";
import { emptyChange, publishLedgerChange } from "./ledger";
import { syncTimeEntryCost } from "./time-cost";

// One transaction per batch, so a project with years of time never holds its
// entries locked for long.
const BATCH = 200;

/**
 * Prices the project's finished time that has no cost: logged while Costing
 * was off, or before a rate covered its day (also billable time that only
 * its bill rate priced). Each entry is priced at its own
 * day's rate, exactly as if it had just ended. An entry with still no rate,
 * or on a locked day, stays unpriced; one that is priced is never touched.
 */
export async function priceProjectTime(input: {
  projectId: string;
  workspaceId: string;
  userId: string;
}): Promise<void> {
  let after: string | null = null;
  for (;;) {
    const entries: { id: string }[] = await db
      .select({ id: timeEntryTable.id })
      .from(timeEntryTable)
      .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
      .leftJoin(
        timeEntryCostTable,
        eq(timeEntryCostTable.timeEntryId, timeEntryTable.id),
      )
      .leftJoin(
        costEntryTable,
        eq(costEntryTable.id, timeEntryCostTable.costEntryId),
      )
      .where(
        and(
          eq(taskTable.projectId, input.projectId),
          isNull(taskTable.deletedAt),
          isNotNull(timeEntryTable.endTime),
          // No row, or billable time priced with no cost rate ("No rate").
          or(
            isNull(timeEntryCostTable.costEntryId),
            isNull(costEntryTable.rateId),
          ),
          notMachineTime,
          // The work order's own ledger prices time on its operations.
          isNull(timeEntryTable.operationId),
          notCorrection,
          after ? gt(timeEntryTable.id, after) : undefined,
        ),
      )
      .orderBy(asc(timeEntryTable.id))
      .limit(BATCH);
    if (entries.length === 0) return;

    const change = emptyChange(input.workspaceId);
    await db.transaction(async (tx) => {
      for (const { id } of entries) {
        // It reads the entry again under a lock, so an edit made meanwhile
        // (or a second click) can't price it twice.
        const made = await syncTimeEntryCost(tx, id, input.userId, {
          onLocked: "skip",
        });
        if (!made) continue;
        for (const projectId of made.projectIds)
          change.projectIds.add(projectId);
        change.created.push(...made.created);
        change.reversed.push(...made.reversed);
      }
    });
    await publishLedgerChange(change, input.userId);
    after = entries.at(-1)?.id ?? null;
    if (entries.length < BATCH) return;
  }
}
