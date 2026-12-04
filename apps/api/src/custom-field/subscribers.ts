import { and, eq, isNull } from "drizzle-orm";
import db from "../database";
import { projectTable } from "../database/schema";
import { eventContext, publishEvent, subscribeToEvent } from "../events";
import {
  type FormulaRefresh,
  refreshFormulaValues,
  refreshTaskFormulas,
} from "./formula-values";

// Formula values follow their inputs. Value edits through the custom field
// routes recompute in the request itself; these cover every other write that
// can change an input: task dates and status (completion), new, copied,
// moved and restored tasks, and the workspace calendar.

/**
 * Recomputes and, when a value changed, tells every open client. The hint
 * is published outside the request's context, so the window that made the
 * edit refreshes too (its own echo is skipped otherwise).
 */
export async function refreshAndAnnounce(refresh: FormulaRefresh) {
  const { taskIds } = refresh;
  const changed = taskIds
    ? await refreshTaskFormulas({ ...refresh, taskIds })
    : await refreshFormulaValues(refresh);
  if (changed.length === 0) return;
  await eventContext.exit(() =>
    publishEvent("custom_field.values_changed", {
      projectId: refresh.projectId,
      taskIds: changed,
    }),
  );
}

type TaskEvent = {
  taskId?: string;
  projectId?: string;
  toProjectId?: string;
};

for (const eventName of [
  "task.created",
  "task.updated",
  "task.due_date_changed",
  "task.start_date_changed",
  "task.status_changed",
  "task.moved",
  "task.restored",
  // A request from intake is a task too (in the triage column).
  "intake.item_created",
]) {
  subscribeToEvent<TaskEvent>(eventName, async (data) => {
    const projectId = data.toProjectId ?? data.projectId;
    if (!data.taskId || !projectId) return;
    await refreshAndAnnounce({ projectId, taskIds: [data.taskId] });
  });
}

// Working days and holidays move business-day results; the time zone moves
// which day a task's date falls on.
subscribeToEvent<{ workspaceId?: string; changed?: string[] }>(
  "workspace.settings_updated",
  async ({ workspaceId, changed }) => {
    if (!workspaceId || !changed) return;
    const zone = changed.includes("timezone");
    const calendar =
      changed.includes("workingDays") || changed.includes("holidays");
    if (!zone && !calendar) return;
    const projects = await db
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.workspaceId, workspaceId),
          isNull(projectTable.deletedAt),
        ),
      );
    for (const project of projects) {
      await refreshAndAnnounce(
        zone
          ? { projectId: project.id }
          : { projectId: project.id, calendarChanged: true },
      );
    }
  },
);
