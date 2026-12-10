import { subscribeToEvent } from "../events";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// An app switched on or off, or its settings changed: every member's open
// tabs (and the desktop app) refetch the app list, so the sidebar, the
// settings page and app gates follow at once. The hint carries ids only.
for (const eventName of [
  "workspace.app_enabled",
  "workspace.app_disabled",
  "workspace.app_settings_updated",
]) {
  subscribeToEvent<{ workspaceId?: string; appKey?: string }>(
    eventName,
    async ({ workspaceId, appKey }) => {
      if (!workspaceId) return;
      await broadcastToWorkspace(workspaceId, {
        type: "WORKSPACE_APPS_UPDATED",
        workspaceId,
        appKey: appKey ?? null,
      });
    },
  );
}
