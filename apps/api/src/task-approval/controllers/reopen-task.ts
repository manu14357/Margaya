import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { isClosedGroup } from "../../column/groups";
import db from "../../database";
import { columnTable } from "../../database/schema";
import { publishEvent } from "../../events";
import updateTaskStatus from "../../task/controllers/update-task-status";
import { taskLockState } from "../queries";

export const NOT_LOCKED_MESSAGE =
  "This task is not locked. Move it like any other task.";
export const REOPEN_TARGET_MESSAGE =
  "Reopen the task into an open column of its project.";

/**
 * Moves a locked task out of its closed column into an open one, recording
 * the reason. The route checks locked_task:reopen; the approval gate of the
 * target column still applies.
 */
async function reopenLockedTask(input: {
  taskId: string;
  userId: string;
  status: string;
  reason: string;
}) {
  const lock = await taskLockState(input.taskId);
  if (!lock) throw new HTTPException(404, { message: "Task not found" });
  if (!lock.locked) {
    throw new HTTPException(409, { message: NOT_LOCKED_MESSAGE });
  }

  const [target] = await db
    .select({ name: columnTable.name, group: columnTable.group })
    .from(columnTable)
    .where(
      and(
        eq(columnTable.projectId, lock.projectId),
        eq(columnTable.slug, input.status),
      ),
    )
    .limit(1);
  if (!target || isClosedGroup(target.group) || target.group === "triage") {
    throw new HTTPException(400, { message: REOPEN_TARGET_MESSAGE });
  }

  const task = await updateTaskStatus({
    id: input.taskId,
    status: input.status,
    currentUserId: input.userId,
    allowLockedExit: true,
  });

  await publishEvent("task.reopened", {
    taskId: input.taskId,
    projectId: lock.projectId,
    userId: input.userId,
    reason: input.reason,
    fromColumnName: lock.columnName,
    toColumnName: target.name,
  });

  return task;
}

export default reopenLockedTask;
