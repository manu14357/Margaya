import { and, eq, isNull, or, sql } from "drizzle-orm";
import { recordAudit } from "../audit-log/record";
import { isLocked } from "../costing/money";
import { getCostingSettings } from "../costing/settings";
import { entryDay } from "../costing/time-cost";
import db from "../database";
import {
  projectTable,
  taskTable,
  timeEntryTable,
  workspaceTable,
} from "../database/schema";
import {
  closeEntries,
  lockOrdersOfTime,
  runAfterCommit,
} from "../production-floor/timers";

// Before accounts stopped their timers on deletion (removed-member.ts), a
// deleted account left its timer running with nobody to stop it. This start-up
// step ends those that existing databases still hold.

/** No person, still open, and not a machine's: machine time never has one. */
const ownerless = and(
  isNull(timeEntryTable.userId),
  isNull(timeEntryTable.endTime),
  isNull(timeEntryTable.correctsId),
  or(
    isNull(timeEntryTable.workKind),
    sql`${timeEntryTable.workKind} <> 'machine'`,
  ),
);

/**
 * Ends each ownerless timer at its own start, so it holds no hours: nothing
 * says how long the person worked, and later changes to the entry may be
 * somebody else's. The workspace's audit log says what happened, and anyone
 * who may correct time can still enter the real hours. Entries on a day the
 * workspace locked stay as they are. Running it again finds nothing to do, and
 * a failure on one entry leaves the others to finish.
 */
export async function endOwnerlessTimers(): Promise<{
  ended: number;
  locked: number;
}> {
  const open = await db
    .select({
      id: timeEntryTable.id,
      startTime: timeEntryTable.startTime,
      operationId: timeEntryTable.operationId,
      taskId: taskTable.id,
      taskNumber: taskTable.number,
      projectId: projectTable.id,
      projectKey: projectTable.slug,
      workspaceId: projectTable.workspaceId,
      timezone: workspaceTable.timezone,
    })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(ownerless)
    .orderBy(timeEntryTable.id);

  const result = { ended: 0, locked: 0 };
  for (const entry of open) {
    const afterCommit: (() => unknown)[] = [];
    try {
      const outcome = await db.transaction(async (tx) => {
        if (entry.operationId) {
          await lockOrdersOfTime(tx, eq(timeEntryTable.id, entry.id));
        }
        // Another instance starting at the same time may have ended it.
        const [current] = await tx
          .select({ id: timeEntryTable.id })
          .from(timeEntryTable)
          .where(and(eq(timeEntryTable.id, entry.id), ownerless))
          .for("update");
        if (!current) return "gone";
        const { lockDate } = await getCostingSettings(entry.workspaceId, tx);
        if (isLocked(entryDay(entry.startTime, entry.timezone), lockDate)) {
          return "locked";
        }
        await closeEntries(
          { tx, afterCommit: (step) => void afterCommit.push(step) },
          [entry],
          { at: entry.startTime, userId: null },
        );
        return "ended";
      });
      if (outcome === "gone") continue;
      result[outcome] += 1;
      if (outcome === "locked") continue;
      await runAfterCommit(afterCommit);
      await recordAudit({
        workspaceId: entry.workspaceId,
        action: "time_entry.ended_without_owner",
        target: {
          type: "task",
          id: entry.taskId,
          label:
            entry.taskNumber === null
              ? null
              : `${entry.projectKey}-${entry.taskNumber}`,
        },
        // The project hides the entry from people who can't open it.
        metadata: {
          projectId: entry.projectId,
          timeEntryId: entry.id,
          startedAt: entry.startTime,
        },
      });
    } catch (error) {
      console.error(`Ending the ownerless timer ${entry.id} failed`, error);
    }
  }
  if (result.ended > 0 || result.locked > 0) {
    console.log(
      `Timers of deleted accounts: ended ${result.ended}, left ${result.locked} on locked days`,
    );
  }
  return result;
}
