import { createId } from "@paralleldrive/cuid2";
import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { defaultBillableForTask } from "../../costing/billable";
import { type LedgerChange, publishLedgerChange } from "../../costing/ledger";
import {
  assertProjectTakesTime,
  guardNewTime,
  syncTimeEntryCost,
} from "../../costing/time-cost";
import db from "../../database";
import { taskTable, timeEntryTable } from "../../database/schema";
import { publishEvent } from "../../events";
import {
  lockOrdersOfTime,
  runAfterCommit,
  settleOperationTime,
} from "../../production-floor/timers";
import { assertTaskUnlocked } from "../../task-approval/guards";
import { assertWeekTakesTime } from "../../time-week/guard";
import { resolveDuration } from "../duration";
import { stopRunningEntries } from "../timer";

async function createTimeEntry({
  taskId,
  userId,
  description,
  startTime,
  endTime,
  stopWithinProjects,
  billable,
}: {
  taskId: string;
  userId: string;
  description?: string;
  startTime: Date;
  endTime?: Date;
  /** A project-limited API key's projects: other timers are out of its reach. */
  stopWithinProjects?: readonly string[] | null;
  /** Omitted: the workspace's costing default (not billable without one). */
  billable?: boolean;
}) {
  // No new time on a locked (closed) task; stopping a running timer stays
  // possible through the stop route.
  if (taskId) await assertTaskUnlocked(taskId);
  const duration = resolveDuration(startTime, endTime);

  const changes: (LedgerChange | null)[] = [];
  const afterCommit: (() => unknown)[] = [];
  const { createdTimeEntry, stoppedEntries } = await db.transaction(
    async (tx) => {
      // A project on hold takes no new time; a locked (exported) day takes
      // none while the Costing app is on.
      await assertProjectTakesTime(tx, taskId, endTime);
      await guardNewTime(tx, taskId, startTime);
      const isBillable = billable ?? (await defaultBillableForTask(tx, taskId));

      if (!endTime) {
        await lockOrdersOfTime(
          tx,
          and(
            eq(timeEntryTable.userId, userId),
            isNull(timeEntryTable.endTime),
          ),
        );
      }
      await assertWeekTakesTime(tx, { taskId, userId, at: [startTime] });
      // Only an open entry is a timer; logging a finished range stops nothing.
      const stoppedEntries = endTime
        ? []
        : await stopRunningEntries(tx, userId, new Date(), stopWithinProjects);
      // Stopping is never refused: a stopped timer whose day is locked is
      // kept unpriced.
      for (const stopped of stoppedEntries) {
        changes.push(
          await syncTimeEntryCost(tx, stopped.id, userId, { onLocked: "skip" }),
        );
      }
      await settleOperationTime(
        { tx, afterCommit: (step) => void afterCommit.push(step) },
        { entryIds: stoppedEntries.map(({ id }) => id), userId },
      );

      const [createdTimeEntry] = await tx
        .insert(timeEntryTable)
        .values({
          id: createId(),
          taskId,
          userId,
          description: description || "",
          startTime,
          endTime: endTime || null,
          duration,
          billable: isBillable,
        })
        .returning();

      if (!createdTimeEntry) {
        throw new HTTPException(500, {
          message: "Failed to create time entry",
        });
      }

      if (createdTimeEntry.endTime) {
        changes.push(await syncTimeEntryCost(tx, createdTimeEntry.id, userId));
      }

      return { createdTimeEntry, stoppedEntries };
    },
  );
  for (const change of changes) await publishLedgerChange(change, userId);
  await runAfterCommit(afterCommit);

  const [task] = await db
    .select({ userId: taskTable.userId, title: taskTable.title })
    .from(taskTable)
    .where(eq(taskTable.id, taskId));

  await publishEvent("time-entry.created", {
    timeEntryId: createdTimeEntry.id,
    taskId: createdTimeEntry.taskId,
    userId,
    type: "create",
    content: "started time tracking",
    taskOwnerId: task?.userId,
    taskTitle: task?.title,
  });

  return { ...createdTimeEntry, stoppedEntries };
}

export default createTimeEntry;
