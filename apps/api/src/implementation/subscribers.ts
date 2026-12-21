import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// A hand-ticked step changed: every member's open hub refetches. Steps that
// tick themselves follow the hints of the records they look at (projects,
// sites, apps, module setup), handled in the web app.
subscribeToEvent<{ workspaceId?: string }>(
  "implementation.step_checked",
  async ({ workspaceId }) => {
    if (!workspaceId) return;
    await broadcastToWorkspace(workspaceId, {
      type: "IMPLEMENTATION_UPDATED",
      workspaceId,
    });
  },
);
