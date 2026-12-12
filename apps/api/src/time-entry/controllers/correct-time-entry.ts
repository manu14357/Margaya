import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { publishLedgerChange } from "../../costing/ledger";
import {
  guardTimeEntryChange,
  syncTimeEntryCost,
} from "../../costing/time-cost";
import { timeEntryTable } from "../../database/schema";
import { settleOperationTime } from "../../production-floor/timers";
import type { PostingContext } from "../../utils/posting";
import { correctedSeconds } from "../corrections";
import { MAX_DURATION_SECONDS } from "../duration";

/**
 * Sets what a finished entry of an approved week comes to: a new entry holds
 * the difference, the entry itself stays as it was. Its cost, on the project
 * and on a work order, follows. The caller has checked that the week is
 * approved, holds its lock and is allowed to do this.
 */
async function correctTimeEntry(
  context: PostingContext,
  input: {
    entry: typeof timeEntryTable.$inferSelect;
    seconds: number;
    userId: string;
  },
): Promise<{ id: string; from: number }> {
  const { tx } = context;
  const { entry, seconds, userId } = input;
  await guardTimeEntryChange(tx, entry.id);
  const [now] = await tx
    .select({ seconds: correctedSeconds })
    .from(timeEntryTable)
    .where(eq(timeEntryTable.id, entry.id));
  const from = now?.seconds ?? 0;
  if (seconds === from) {
    throw new HTTPException(400, {
      message: "That is what the entry says already",
    });
  }
  if (seconds > MAX_DURATION_SECONDS) {
    throw new HTTPException(400, {
      message: "The time range is too long to record.",
    });
  }
  const [correction] = await tx
    .insert(timeEntryTable)
    .values({
      taskId: entry.taskId,
      userId: entry.userId,
      // Everyone who reads the task reads an entry's description. The reason
      // is between the person and whoever decides their hours, so it stays
      // in the week's history only.
      description: null,
      startTime: entry.startTime,
      endTime: entry.startTime,
      duration: seconds - from,
      billable: entry.billable,
      operationId: entry.operationId,
      workKind: entry.workKind,
      workCenterId: entry.workCenterId,
      correctsId: entry.id,
    })
    .returning({ id: timeEntryTable.id });
  if (!correction) {
    throw new HTTPException(500, { message: "Failed to save the correction" });
  }
  const change = await syncTimeEntryCost(tx, entry.id, userId);
  context.afterCommit(() => publishLedgerChange(change, userId));
  await settleOperationTime(context, { entryIds: [entry.id], userId });
  return { id: correction.id, from };
}

export default correctTimeEntry;
