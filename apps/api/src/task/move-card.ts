import { eq } from "drizzle-orm";
import { columnTable, taskTable } from "../database/schema";
import { publishEvent } from "../events";
import type { PostingContext } from "../utils/posting";
import type { LandingColumn } from "./landing";
import { completedAtAssignment, taskGroupOf } from "./scope";

/**
 * Moves the task that is a record's card to `column`, in the record's own
 * transaction, and tells the board after the commit. With `stayInGroup` a
 * card already in a column of the same kind stays where somebody put it.
 */
export async function moveRecordCard(
  { tx, afterCommit }: PostingContext,
  input: {
    taskId: string;
    projectId: string;
    userId: string | null;
    column: LandingColumn | null;
    stayInGroup: boolean;
  },
): Promise<void> {
  const { taskId, projectId, userId, column } = input;
  if (!column) return;
  const [task] = await tx
    .select({
      status: taskTable.status,
      title: taskTable.title,
      userId: taskTable.userId,
      group: columnTable.group,
    })
    .from(taskTable)
    .leftJoin(columnTable, eq(columnTable.id, taskTable.columnId))
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!task || column.slug === task.status) return;
  if (input.stayInGroup && task.group === column.group) return;
  await tx
    .update(taskTable)
    .set({
      status: column.slug,
      columnId: column.id,
      completedAt: completedAtAssignment(
        taskGroupOf(column.slug, column),
        new Date(),
      ),
    })
    .where(eq(taskTable.id, taskId));
  afterCommit(async () => {
    await publishEvent("task.status_changed", {
      taskId,
      projectId,
      userId,
      oldStatus: task.status,
      newStatus: column.slug,
      title: task.title,
      assigneeId: task.userId,
      type: "status_changed",
    });
    await publishEvent("task-relation.refresh", { projectId, userId });
  });
}
