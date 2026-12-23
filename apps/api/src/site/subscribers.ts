import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// Sites are workspace-wide settings: every member's open pickers and the
// settings page refetch. The hint carries ids only.
for (const eventName of [
  "site.created",
  "site.updated",
  "site.archived",
  "site.unarchived",
  "site.deleted",
]) {
  subscribeToEvent<{ workspaceId?: string }>(
    eventName,
    async ({ workspaceId }) => {
      if (!workspaceId) return;
      await broadcastToWorkspace(workspaceId, {
        type: "SITES_UPDATED",
        workspaceId,
      });
    },
  );
}
