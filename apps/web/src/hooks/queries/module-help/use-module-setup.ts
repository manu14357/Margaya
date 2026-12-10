import type { AppKey } from "@margaya/apps";
import { useQuery } from "@tanstack/react-query";
import { getModuleSetup } from "@/fetchers/module-help/module-help";

export const moduleSetupKeys = {
  all: (workspaceId: string) => ["module-setup", workspaceId] as const,
  one: (workspaceId: string, appKey: AppKey) =>
    ["module-setup", workspaceId, appKey] as const,
};

/** A module's setup checklist and sample-data state (its intro card). */
export function useModuleSetup(
  workspaceId: string,
  appKey: AppKey,
  enabled = true,
) {
  return useQuery({
    queryKey: moduleSetupKeys.one(workspaceId, appKey),
    queryFn: () => getModuleSetup(workspaceId, appKey),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 60 * 1000,
  });
}
