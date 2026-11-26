import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// Tags are workspace-wide: a create, rename, recolor or delete shows in every
// project's page lists, so every member's tabs refetch (user socket, so tabs
// without a project socket hear it too). The hint names no page or project.
subscribeToEvent<{ workspaceId?: string }>(
  "page_tag.changed",
  async ({ workspaceId }) => {
    if (!workspaceId) return;
    await broadcastToWorkspace(workspaceId, {
      type: "PAGE_TAGS_UPDATED",
      workspaceId,
    });
  },
);
