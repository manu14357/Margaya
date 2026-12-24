import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import { taskReminderSentTable, taskTable } from "../../database/schema";
import { publishEvent } from "../../events";
import { assertTaskUnlocked } from "../../task-approval/guards";
import { validateDateRange } from "../../utils/validate-dates";
import { withAssigneeIds } from "../assignees";

async function updateTaskDueDate({
  id,
  dueDate,
  currentUserId,
}: {
  id: string;
  dueDate: Date | null;
  currentUserId: string;
}) {
  // Closed tasks in a locking column are read-only (task-approval/).
  await assertTaskUnlocked(id);
  const existingTask = await db.query.taskTable.findFirst({
    where: eq(taskTable.id, id),
  });

  if (!existingTask) {
    throw new HTTPException(404, {
      message: "Task not found",
    });
  }

  // The same date changes nothing: no history row, and reminders already
  // sent for it stay sent.
  if (
    (existingTask.dueDate?.getTime() ?? null) === (dueDate?.getTime() ?? null)
  ) {
    return withAssigneeIds(existingTask);
  }

  validateDateRange(existingTask.startDate, dueDate);

  // Clear sent reminders so new due date triggers fresh notifications
  await db
    .delete(taskReminderSentTable)
    .where(eq(taskReminderSentTable.taskId, id));

  const [updatedTask] = await db
    .update(taskTable)
    .set({ dueDate: dueDate || null })
    .where(eq(taskTable.id, id))
    .returning();

  if (!updatedTask) {
    throw new HTTPException(500, {
      message: "Failed to update task due date",
    });
  }

  await publishEvent("task.due_date_changed", {
    taskId: updatedTask.id,
    projectId: updatedTask.projectId,
    userId: currentUserId,
    oldDueDate: existingTask.dueDate,
    newDueDate: dueDate,
    title: updatedTask.title,
    type: "due_date_changed",
  });

  return withAssigneeIds(updatedTask);
}

export default updateTaskDueDate;
