import { eq } from "drizzle-orm";
import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import { changeRequestTable, taskTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";
import { onApprovalResolved } from "./stage-service";

// Side effects of change request events:
// - the task's approval decides the approved stage (stage-service.ts);
// - audit entries with ids, the number and stages (never the reason), and
//   the task's current project as metadata.projectId, so readers who can't
//   see that project never see the entry;
// - the workspace hint that refreshes change request screens. It names only
//   the workspace, so a change request in a restricted project is not
//   revealed; each member's refetch returns what they may see.

type EventData = Record<string, unknown>;

const str = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

void subscribeToEvent<{
  taskId?: string;
  requestId?: string;
  userId?: string;
  outcome?: string;
}>("task.approval_resolved", onApprovalResolved);

const AUDITED: Record<string, AuditAction> = {
  "change_request.created": "change_request.created",
  "change_request.stage_changed": "change_request.stage_changed",
  "change_request.released": "change_request.released",
  "change_request.deleted": "change_request.deleted",
};

for (const [eventName, action] of Object.entries(AUDITED)) {
  void subscribeToEvent<EventData>(eventName, async (data) => {
    const workspaceId = str(data.workspaceId);
    const changeRequestId = str(data.changeRequestId);
    if (!workspaceId || !changeRequestId) return;
    const taskId = str(data.taskId);
    await trackAudit(async () => {
      const [task] = taskId
        ? await db
            .select({ projectId: taskTable.projectId })
            .from(taskTable)
            .where(eq(taskTable.id, taskId))
            .limit(1)
        : [];
      await recordAudit({
        workspaceId,
        action,
        target: {
          type: "change_request",
          id: changeRequestId,
          label: str(data.number),
        },
        metadata: {
          taskId,
          projectId: task?.projectId ?? str(data.projectId),
          from: str(data.from),
          to: str(data.to),
        },
        actor: { userId: str(data.userId) },
      });
    });
  });
}

/** Events that change what change request screens show. */
export const CHANGE_REQUEST_HINT_EVENTS = [
  "change_request.created",
  "change_request.updated",
  "change_request.items_changed",
  "change_request.stage_changed",
  "change_request.released",
  "change_request.deleted",
  "change_request.categories_changed",
] as const;

for (const eventName of CHANGE_REQUEST_HINT_EVENTS) {
  void subscribeToEvent<{ workspaceId?: string }>(
    eventName,
    async ({ workspaceId }) => {
      if (!workspaceId) return;
      await broadcastToWorkspace(workspaceId, {
        type: "CHANGE_REQUESTS_CHANGED",
        workspaceId,
      });
    },
  );
}

// An approval was asked for, withdrawn or decided on a change request's task:
// its screens show the approval state, so they refresh too (a withdrawn
// request moves no stage, so nothing else would tell them). Other tasks cost one indexed
// lookup.
for (const eventName of [
  "task.approval_requested",
  "task.approval_cancelled",
  "task.approval_resolved",
] as const) {
  void subscribeToEvent<{ taskId?: string }>(eventName, async (data) => {
    const taskId = str(data.taskId);
    if (!taskId) return;
    const [row] = await db
      .select({ workspaceId: changeRequestTable.workspaceId })
      .from(changeRequestTable)
      .where(eq(changeRequestTable.taskId, taskId))
      .limit(1);
    if (!row) return;
    await broadcastToWorkspace(row.workspaceId, {
      type: "CHANGE_REQUESTS_CHANGED",
      workspaceId: row.workspaceId,
    });
  });
}
