import { type AppKey, isAppKey } from "@margaya/apps";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import {
  getWorkspaceAppSettings,
  listWorkspaceApps,
} from "@/fetchers/workspace-app/workspace-app";

// One prefix per workspace: a switch, a settings change or the
// WORKSPACE_APPS_UPDATED hint refreshes everything about its apps at once.
export const workspaceAppKeys = {
  all: (workspaceId: string) => ["workspace-apps", workspaceId] as const,
  list: (workspaceId: string) =>
    ["workspace-apps", workspaceId, "list"] as const,
  settings: (workspaceId: string, appKey: AppKey) =>
    ["workspace-apps", workspaceId, "settings", appKey] as const,
};

/** Every app with its switch, for Customize sidebar → Modules. */
export function useWorkspaceAppList(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceAppKeys.list(workspaceId ?? ""),
    queryFn: () => listWorkspaceApps(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * The apps switched on for the workspace. `data` and `enabledKeys` are the
 * enabled keys (empty while loading); `isEnabled(key)` is false until the
 * list loads, so app screens show their loading state, never a flash of an
 * off-app page or of the app.
 */
export function useWorkspaceApps(workspaceId: string | undefined) {
  const query = useWorkspaceAppList(workspaceId);
  const enabledKeys = useMemo<AppKey[]>(
    () => (query.data?.enabled ?? []).filter(isAppKey),
    [query.data],
  );
  const isEnabled = useCallback(
    (key: AppKey) => enabledKeys.includes(key),
    [enabledKeys],
  );
  return {
    ...query,
    data: query.data ? enabledKeys : undefined,
    enabledKeys,
    isEnabled,
  };
}

/** One app's workspace settings (defaults filled in by the server). */
export function useWorkspaceAppSettings(
  workspaceId: string | undefined,
  appKey: AppKey,
) {
  return useQuery({
    queryKey: workspaceAppKeys.settings(workspaceId ?? "", appKey),
    queryFn: () => getWorkspaceAppSettings(workspaceId ?? "", appKey),
    enabled: Boolean(workspaceId),
  });
}
