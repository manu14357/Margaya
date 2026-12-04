import { eq } from "drizzle-orm";
import db from "../database";
import { inspectionRunTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { insertTaskActivity } from "../task-activity/insert-activity";

// Inspection history on the task: a row when an inspection completes and
// one per amendment. Snapshots keep them readable after renames.

subscribeToEvent<{
  taskId?: string;
  runId?: string;
  userId?: string;
  checklistName?: string;
  outcome?: string;
  score?: number | null;
  failedCount?: number;
}>("inspection.completed", async (data) => {
  if (!data.taskId || !data.runId) return;
  await insertTaskActivity({
    taskId: data.taskId,
    type: "inspection_completed",
    userId: data.userId ?? null,
    eventData: {
      runId: data.runId,
      checklistName: data.checklistName ?? "",
      outcome: data.outcome ?? null,
      score: data.score ?? null,
      failedCount: data.failedCount ?? 0,
    },
  });
});

subscribeToEvent<{
  taskId?: string;
  runId?: string;
  userId?: string;
  itemLabel?: string;
  checklistName?: string;
  reason?: string;
}>("inspection.amended", async (data) => {
  if (!data.taskId || !data.runId) return;
  await insertTaskActivity({
    taskId: data.taskId,
    type: "inspection_amended",
    userId: data.userId ?? null,
    eventData: {
      runId: data.runId,
      checklistName: data.checklistName ?? "",
      itemLabel: data.itemLabel ?? "",
      reason: data.reason ?? "",
    },
  });
});

// A task moved to another project takes its inspections along, so they
// list, gate and authorize with the project the task is in now.
subscribeToEvent<{ taskId?: string; toProjectId?: string }>(
  "task.moved",
  async ({ taskId, toProjectId }) => {
    if (!taskId || !toProjectId) return;
    await db
      .update(inspectionRunTable)
      .set({ projectId: toProjectId })
      .where(eq(inspectionRunTable.taskId, taskId));
  },
);
