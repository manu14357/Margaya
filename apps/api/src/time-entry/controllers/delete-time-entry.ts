import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type LedgerChange, publishLedgerChange } from "../../costing/ledger";
import {
  guardTimeEntryChange,
  reverseTimeEntryCost,
} from "../../costing/time-cost";
import db from "../../database";
import { timeEntryTable } from "../../database/schema";
import {
  lockOrdersOfTime,
  pauseIdleOperations,
  releaseOperationTime,
  runAfterCommit,
} from "../../production-floor/timers";
import { assertTaskUnlocked } from "../../task-approval/guards";
import { assertWeekTakesTime } from "../../time-week/guard";
import type { PostingContext } from "../../utils/posting";
import { TIME_ENTRY_NOT_FOUND } from "../access";
import { assertNotCorrection, dropCorrections } from "../corrections";
import { lockOthersTime, recordOthersTime } from "../others-time";

/**
 * Deletes a time entry. Its author may always delete it; anyone else needs
 * the right to delete tasks (workspace admins and owners by default), or for
 * time on a work order's operation the right to supervise work orders. An
 * entry whose author was removed can only be deleted that way.
 */
async function deleteTimeEntry({
  timeEntryId,
  userId,
  mayDeleteOthers,
}: {
  timeEntryId: string;
  userId: string;
  mayDeleteOthers: (operationId: string | null) => Promise<boolean>;
}) {
  const [entry] = await db
    .select()
    .from(timeEntryTable)
    .where(eq(timeEntryTable.id, timeEntryId))
    .limit(1);
  if (!entry) throw new HTTPException(404, { message: TIME_ENTRY_NOT_FOUND });

  if (entry.userId !== userId && !(await mayDeleteOthers(entry.operationId))) {
    throw new HTTPException(403, {
      message: "Only the person who logged this time can delete it",
    });
  }

  assertNotCorrection(entry);
  if (entry.taskId) await assertTaskUnlocked(entry.taskId);

  // A priced entry leaves a reversal row in the cost ledger; a locked day
  // refuses the delete.
  let change: LedgerChange | null = null;
  const afterCommit: (() => unknown)[] = [];
  const deleted = await db.transaction(async (tx) => {
    if (entry.operationId) {
      await lockOrdersOfTime(tx, eq(timeEntryTable.id, timeEntryId));
    }
    await assertWeekTakesTime(tx, { ...entry, at: [entry.startTime] });
    await guardTimeEntryChange(tx, timeEntryId);
    change = await reverseTimeEntryCost(tx, timeEntryId, userId);
    const context: PostingContext = {
      tx,
      afterCommit: (step) => void afterCommit.push(step),
    };
    const others =
      entry.userId === userId ? null : await lockOthersTime(tx, timeEntryId);
    const operationId = await releaseOperationTime(context, {
      entryId: timeEntryId,
      userId,
    });
    await dropCorrections(tx, timeEntryId);
    const [row] = await tx
      .delete(timeEntryTable)
      .where(eq(timeEntryTable.id, timeEntryId))
      .returning();
    if (operationId) await pauseIdleOperations(context, [operationId]);
    if (others) {
      await recordOthersTime(context, { ...others, next: null, userId });
    }
    return row;
  });
  if (!deleted) throw new HTTPException(404, { message: TIME_ENTRY_NOT_FOUND });
  await publishLedgerChange(change, userId);
  await runAfterCommit(afterCommit);

  return deleted;
}

export default deleteTimeEntry;
