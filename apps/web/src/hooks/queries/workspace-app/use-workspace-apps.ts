import { type AppKey, isAppKey } from "@margaya/apps";
import { type QueryClient, useQueries, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import {
  getWorkspaceAppSettings,
  listWorkspaceApps,
  type WorkspaceAppList,
} from "@/fetchers/workspace-app/workspace-app";

import { workspaceWideRead } from "@/lib/workspace-wide-read";

// One prefix per workspace: a switch, a settings change or the
// WORKSPACE_APPS_UPDATED hint refreshes everything about its apps at once.
export const workspaceAppKeys = {
  all: (workspaceId: string) => ["workspace-apps", workspaceId] as const,
  list: (workspaceId: string) =>
    ["workspace-apps", workspaceId, "list"] as const,
  settings: (workspaceId: string, appKey: AppKey) =>
    ["workspace-apps", workspaceId, "settings", appKey] as const,
};

const NO_APPS: WorkspaceAppList = { apps: [], enabled: [] };

/** A guest has no apps: nothing on, nothing to switch. */
function appListOf(client: QueryClient, workspaceId: string) {
  return workspaceWideRead(
    client,
    workspaceId,
    () => listWorkspaceApps(workspaceId),
    NO_APPS,
  );
}

/** Every app with its switch, for Customize sidebar → Modules. */
export function useWorkspaceAppList(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceAppKeys.list(workspaceId ?? ""),
    queryFn: ({ client }) => appListOf(client, workspaceId ?? ""),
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

/** The apps that are on in at least one of these workspaces. */
export function useAppsOfWorkspaces(workspaceIds: readonly string[]): AppKey[] {
  return useQueries({
    queries: workspaceIds.map((workspaceId) => ({
      queryKey: workspaceAppKeys.list(workspaceId),
      queryFn: ({ client }) => appListOf(client, workspaceId),
      staleTime: 5 * 60 * 1000,
    })),
    combine: (results) => [
      ...new Set(
        results.flatMap((result) =>
          (result.data?.enabled ?? []).filter(isAppKey),
        ),
      ),
    ],
  });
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
