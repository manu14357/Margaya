import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// Groups are workspace-wide: every member's open assignee pickers and the
// Groups settings page refetch. The hint carries ids only.
for (const eventName of [
  "workspace_group.created",
  "workspace_group.updated",
  "workspace_group.members_changed",
  "workspace_group.deleted",
]) {
  subscribeToEvent<{ workspaceId?: string; groupId?: string }>(
    eventName,
    async ({ workspaceId, groupId }) => {
      if (!workspaceId) return;
      await broadcastToWorkspace(workspaceId, {
        type: "GROUPS_UPDATED",
        workspaceId,
        ...(groupId ? { recordId: groupId } : {}),
      });
    },
  );
}
