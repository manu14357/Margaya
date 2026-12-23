import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// Extensions are workspace-wide: every member's project tabs, task buttons
// and the Extensions settings page refetch. The hint carries ids only.
for (const eventName of [
  "extension.created",
  "extension.updated",
  "extension.secret_rotated",
  "extension.deleted",
]) {
  subscribeToEvent<{ workspaceId?: string; extensionId?: string }>(
    eventName,
    async ({ workspaceId, extensionId }) => {
      if (!workspaceId) return;
      await broadcastToWorkspace(workspaceId, {
        type: "EXTENSIONS_UPDATED",
        workspaceId,
        ...(extensionId ? { recordId: extensionId } : {}),
      });
    },
  );
}
