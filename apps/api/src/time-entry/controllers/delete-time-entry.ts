import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type LedgerChange, publishLedgerChange } from "../../costing/ledger";
import {
  guardTimeEntryChange,
  reverseTimeEntryCost,
} from "../../costing/time-cost";
import db from "../../database";
import { timeEntryTable } from "../../database/schema";
import { assertTaskUnlocked } from "../../task-approval/guards";
import { TIME_ENTRY_NOT_FOUND } from "../access";

/**
 * Deletes a time entry. Its author may always delete it; anyone else needs
 * the right to delete tasks (workspace admins and owners by default). An
 * entry whose author was removed can only be deleted that way.
 */
async function deleteTimeEntry({
  timeEntryId,
  userId,
  mayDeleteOthers,
}: {
  timeEntryId: string;
  userId: string;
  mayDeleteOthers: () => Promise<boolean>;
}) {
  const [entry] = await db
    .select({ userId: timeEntryTable.userId, taskId: timeEntryTable.taskId })
    .from(timeEntryTable)
    .where(eq(timeEntryTable.id, timeEntryId))
    .limit(1);
  if (!entry) throw new HTTPException(404, { message: TIME_ENTRY_NOT_FOUND });

  if (entry.userId !== userId && !(await mayDeleteOthers())) {
    throw new HTTPException(403, {
      message: "Only the person who logged this time can delete it",
    });
  }

  if (entry.taskId) await assertTaskUnlocked(entry.taskId);

  // A priced entry leaves a reversal row in the cost ledger; a locked day
  // refuses the delete.
  let change: LedgerChange | null = null;
  const deleted = await db.transaction(async (tx) => {
    await guardTimeEntryChange(tx, timeEntryId);
    change = await reverseTimeEntryCost(tx, timeEntryId, userId);
    const [row] = await tx
      .delete(timeEntryTable)
      .where(eq(timeEntryTable.id, timeEntryId))
      .returning();
    return row;
  });
  if (!deleted) throw new HTTPException(404, { message: TIME_ENTRY_NOT_FOUND });
  await publishLedgerChange(change, userId);

  return deleted;
}

export default deleteTimeEntry;
