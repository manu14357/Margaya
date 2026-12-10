import type { AppKey } from "@margaya/apps";
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  loadModuleSampleData,
  removeModuleSampleData,
} from "@/fetchers/module-help/module-help";
import { moduleSetupKeys } from "@/hooks/queries/module-help/use-module-setup";

/**
 * Sample data adds or removes records across the module and a project, so
 * the module's own queries (each starts with its key: ["quality", …],
 * ["maintenance", …]) and the project list refresh with the checklist.
 */
function refreshAfterSample(
  queryClient: QueryClient,
  workspaceId: string,
  appKey: AppKey,
) {
  return Promise.all([
    queryClient.invalidateQueries({
      queryKey: moduleSetupKeys.one(workspaceId, appKey),
    }),
    queryClient.invalidateQueries({ queryKey: [appKey] }),
    queryClient.invalidateQueries({ queryKey: ["projects", workspaceId] }),
  ]);
}

export function useLoadModuleSampleData(workspaceId: string, appKey: AppKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (locale?: string) =>
      loadModuleSampleData(workspaceId, appKey, locale),
    onSuccess: (setup) => {
      queryClient.setQueryData(moduleSetupKeys.one(workspaceId, appKey), setup);
    },
    // A failure part way may still have made records.
    onSettled: () => refreshAfterSample(queryClient, workspaceId, appKey),
  });
}

export function useRemoveModuleSampleData(workspaceId: string, appKey: AppKey) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => removeModuleSampleData(workspaceId, appKey),
    onSuccess: (result) => {
      queryClient.setQueryData(
        moduleSetupKeys.one(workspaceId, appKey),
        result.setup,
      );
    },
    onSettled: () => refreshAfterSample(queryClient, workspaceId, appKey),
  });
}
