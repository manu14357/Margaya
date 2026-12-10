import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// Units are workspace-wide: every member's unit pickers and the settings
// page refetch. The hint carries ids only.
subscribeToEvent<{ workspaceId?: string }>(
  "unit.changed",
  async ({ workspaceId }) => {
    if (!workspaceId) return;
    await broadcastToWorkspace(workspaceId, {
      type: "UNITS_UPDATED",
      workspaceId,
    });
  },
);
