import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type LedgerChange, publishLedgerChange } from "../../costing/ledger";
import {
  guardNewTime,
  guardTimeEntryChange,
  syncTimeEntryCost,
} from "../../costing/time-cost";
import db from "../../database";
import { timeEntryTable } from "../../database/schema";
import {
  lockOrdersOfTime,
  runAfterCommit,
  settleOperationTime,
} from "../../production-floor/timers";
import { assertTaskUnlocked } from "../../task-approval/guards";
import { assertWeekTakesTime } from "../../time-week/guard";
import type { PostingContext } from "../../utils/posting";
import { TIME_ENTRY_NOT_FOUND } from "../access";
import { assertNotCorrection, dropCorrections } from "../corrections";
import { resolveDuration } from "../duration";
import {
  assertOthersTime,
  lockOthersTime,
  recordOthersTime,
} from "../others-time";

type UpdateTimeEntryParams = {
  timeEntryId: string;
  userId: string;
  /** Whether the caller may change entries others logged (as for delete). */
  mayChangeOthers: (operationId: string | null) => Promise<boolean>;
  startTime: Date;
  endTime?: Date;
  description?: string;
  /** Omitted keeps the entry's billable flag. */
  billable?: boolean;
};

async function updateTimeEntry(params: UpdateTimeEntryParams) {
  const { timeEntryId, userId, mayChangeOthers, startTime, endTime } = params;
  const { description, billable } = params;

  const [existingTimeEntry] = await db
    .select()
    .from(timeEntryTable)
    .where(eq(timeEntryTable.id, timeEntryId));

  if (!existingTimeEntry) {
    throw new HTTPException(404, { message: TIME_ENTRY_NOT_FOUND });
  }
  if (
    existingTimeEntry.userId !== userId &&
    !(await mayChangeOthers(existingTimeEntry.operationId))
  ) {
    throw new HTTPException(403, {
      message: "Only the person who logged this time can change it",
    });
  }

  assertNotCorrection(existingTimeEntry);
  if (existingTimeEntry.taskId) {
    await assertTaskUnlocked(existingTimeEntry.taskId);
  }

  const effectiveEndTime = endTime ?? existingTimeEntry.endTime;

  const duration = resolveDuration(startTime, effectiveEndTime ?? undefined);

  // The costing guard (its locked day) runs before the write and the new
  // pricing after it, in one transaction: a refused day rolls the edit back.
  let change: LedgerChange | null = null;
  const afterCommit: (() => unknown)[] = [];
  const next = { startTime, endTime: effectiveEndTime };
  const updatedTimeEntry = await db.transaction(async (tx) => {
    const context: PostingContext = {
      tx,
      afterCommit: (step) => void afterCommit.push(step),
    };
    if (existingTimeEntry.operationId) {
      await lockOrdersOfTime(tx, eq(timeEntryTable.id, timeEntryId));
    }
    const others =
      existingTimeEntry.userId === userId
        ? null
        : await lockOthersTime(tx, timeEntryId);
    if (others) await assertOthersTime(tx, { ...others, next });
    await assertWeekTakesTime(tx, {
      taskId: existingTimeEntry.taskId,
      userId: existingTimeEntry.userId,
      at: [existingTimeEntry.startTime, startTime],
    });
    await guardTimeEntryChange(tx, timeEntryId);
    // The day it moves to. Time on an operation and machine time are priced
    // by their order, so the pricing below would not refuse a locked one.
    if (startTime.getTime() !== existingTimeEntry.startTime.getTime()) {
      await guardNewTime(tx, existingTimeEntry.taskId, startTime);
    }
    if (
      startTime.getTime() !== existingTimeEntry.startTime.getTime() ||
      effectiveEndTime?.getTime() !== existingTimeEntry.endTime?.getTime()
    ) {
      await dropCorrections(tx, timeEntryId);
    }
    const [updated] = await tx
      .update(timeEntryTable)
      .set({
        startTime,
        endTime: effectiveEndTime,
        duration,
        ...(description !== undefined && { description }),
        ...(billable !== undefined && { billable }),
      })
      .where(eq(timeEntryTable.id, timeEntryId))
      .returning();
    if (updated) {
      change = await syncTimeEntryCost(tx, timeEntryId, userId);
      if (updated.operationId) {
        await settleOperationTime(context, {
          entryIds: [timeEntryId],
          userId,
        });
      }
      if (others) await recordOthersTime(context, { ...others, next, userId });
    }
    return updated;
  });
  await publishLedgerChange(change, userId);
  await runAfterCommit(afterCommit);

  return updatedTimeEntry;
}

export default updateTimeEntry;
