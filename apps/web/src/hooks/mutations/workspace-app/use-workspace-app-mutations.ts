import type { AppKey } from "@margaya/apps";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  setWorkspaceApp,
  updateWorkspaceAppSettings,
} from "@/fetchers/workspace-app/workspace-app";
import { workspaceAppKeys } from "@/hooks/queries/workspace-app/use-workspace-apps";

/** Switches an app on or off; the list answer replaces the cache. */
export function useSetWorkspaceApp(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { appKey: AppKey; enabled: boolean }) =>
      setWorkspaceApp(workspaceId, input.appKey, input.enabled),
    onSuccess: (list) => {
      queryClient.setQueryData(workspaceAppKeys.list(workspaceId), list);
      return queryClient.invalidateQueries({
        queryKey: workspaceAppKeys.all(workspaceId),
      });
    },
    // A refusal (409) names apps to switch first; the list may be stale.
    onError: () =>
      queryClient.invalidateQueries({
        queryKey: workspaceAppKeys.list(workspaceId),
      }),
  });
}

/** Merges fields into an app's settings. */
export function useUpdateWorkspaceAppSettings(
  workspaceId: string,
  appKey: AppKey,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (settings: Record<string, unknown>) =>
      updateWorkspaceAppSettings(workspaceId, appKey, settings),
    onSuccess: (result) => {
      queryClient.setQueryData(
        workspaceAppKeys.settings(workspaceId, appKey),
        result,
      );
    },
  });
}
