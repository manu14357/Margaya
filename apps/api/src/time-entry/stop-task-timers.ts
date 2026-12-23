import { and, eq, inArray, isNull } from "drizzle-orm";
import { type LedgerChange, publishLedgerChange } from "../costing/ledger";
import { syncTimeEntryCost } from "../costing/time-cost";
import db from "../database";
import { timeEntryTable } from "../database/schema";
import {
  lockOrdersOfTime,
  runAfterCommit,
  settleOperationTime,
} from "../production-floor/timers";
import { closingValues } from "./timer";

/**
 * Stops every timer still running on these tasks, whoever started it, at
 * `now`. For work that ends for everyone at once (a maintenance order is
 * completed or cancelled): a timer nobody stops would go on adding labour to
 * a job that is over. Priced in the same transaction; a locked day never
 * refuses a stop, the time is then kept unpriced.
 */
export async function stopTaskTimers(
  taskIds: readonly string[],
  actorId: string | null,
  now = new Date(),
): Promise<number> {
  if (taskIds.length === 0) return 0;
  const changes: (LedgerChange | null)[] = [];
  const afterCommit: (() => unknown)[] = [];
  const stopped = await db.transaction(async (tx) => {
    await lockOrdersOfTime(
      tx,
      and(
        inArray(timeEntryTable.taskId, [...taskIds]),
        isNull(timeEntryTable.endTime),
      ),
    );
    const running = await tx
      .select({ id: timeEntryTable.id, startTime: timeEntryTable.startTime })
      .from(timeEntryTable)
      .where(
        and(
          inArray(timeEntryTable.taskId, [...taskIds]),
          isNull(timeEntryTable.endTime),
        ),
      )
      .orderBy(timeEntryTable.id)
      .for("update");
    for (const entry of running) {
      await tx
        .update(timeEntryTable)
        .set(closingValues(entry.startTime, now))
        .where(eq(timeEntryTable.id, entry.id));
      changes.push(
        await syncTimeEntryCost(tx, entry.id, actorId, { onLocked: "skip" }),
      );
    }
    await settleOperationTime(
      { tx, afterCommit: (step) => void afterCommit.push(step) },
      { entryIds: running.map(({ id }) => id), userId: actorId },
    );
    return running.length;
  });
  for (const change of changes) await publishLedgerChange(change, actorId);
  await runAfterCommit(afterCommit);
  return stopped;
}
