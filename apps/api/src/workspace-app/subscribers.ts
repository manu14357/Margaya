import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";

// An app switched on or off, or its settings changed: every member's open
// tabs (and the desktop app) refetch the app list, so the sidebar, the
// settings page and app gates follow at once. The hint carries ids only. A
// type switch or a new workspace turns several apps on in a row: the first
// goes out at once, the rest become one trailing hint (ws/record-hints.ts).
for (const eventName of [
  "workspace.app_enabled",
  "workspace.app_disabled",
  "workspace.app_settings_updated",
]) {
  subscribeToEvent<{ workspaceId?: string; appKey?: string }>(
    eventName,
    async ({ workspaceId, appKey }) => {
      if (!workspaceId) return;
      await hintRecordReaders(
        {
          workspaceId,
          type: "WORKSPACE_APPS_UPDATED",
          recordType: "app",
          recordId: appKey ?? null,
        },
        // Every member: the rail and app gates are everyone's.
        {},
      );
    },
  );
}
