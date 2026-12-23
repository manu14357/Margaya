import { and, eq, isNull } from "drizzle-orm";
import db from "../database";
import { projectTable, taskTable, timeEntryTable } from "../database/schema";
import stopTimeEntry from "./controllers/stop-time-entry";

/**
 * Stops whatever a person has running in a workspace they just left. They
 * can't open it any more, so the hours would grow until they started another
 * timer somewhere. Each stops as if they had stopped it: priced, and the
 * operation it was on settled. Timers in their other workspaces keep running.
 */
export async function stopTimersOfRemovedMember(
  workspaceId: string,
  userId: string,
) {
  const running = await db
    .select({ id: timeEntryTable.id })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(timeEntryTable.userId, userId),
        isNull(timeEntryTable.endTime),
        eq(projectTable.workspaceId, workspaceId),
      ),
    );
  for (const { id } of running) {
    await stopTimeEntry({
      timeEntryId: id,
      userId,
      mayChangeOthers: async () => false,
    });
  }
}
