import { and, eq, isNull } from "drizzle-orm";
import db from "../database";
import { projectTable, taskTable, timeEntryTable } from "../database/schema";
import stopTimeEntry from "./controllers/stop-time-entry";

function runningTimers() {
  return db.select({ id: timeEntryTable.id }).from(timeEntryTable);
}

/** One that fails doesn't keep the others running; the caller still hears. */
async function stopEach(running: { id: string }[], userId: string) {
  const errors: unknown[] = [];
  for (const { id } of running) {
    try {
      await stopTimeEntry({
        timeEntryId: id,
        userId,
        mayChangeOthers: async () => false,
      });
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) {
    throw new AggregateError(errors, `${errors.length} timers didn't stop`);
  }
}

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
  const running = await runningTimers()
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(timeEntryTable.userId, userId),
        isNull(timeEntryTable.endTime),
        eq(projectTable.workspaceId, workspaceId),
      ),
    );
  await stopEach(running, userId);
}

/**
 * Stops whatever an account has running, in every workspace: it is being
 * deleted (the entry keeps its hours but loses its person, so nobody could
 * stop it) or it can no longer sign in. Call it before the user row goes.
 */
export async function stopTimersOfAccount(userId: string) {
  const running = await runningTimers().where(
    and(eq(timeEntryTable.userId, userId), isNull(timeEntryTable.endTime)),
  );
  await stopEach(running, userId);
}
