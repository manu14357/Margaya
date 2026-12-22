import { useQuery } from "@tanstack/react-query";
import { listGaugeTypes } from "@/fetchers/quality/gauge-types";

// Under ["quality", workspaceId], so QUALITY_CHANGED refreshes them.
export const gaugeTypeKeys = {
  all: (workspaceId: string) =>
    ["quality", workspaceId, "gauge-types"] as const,
  list: (workspaceId: string, includeArchived: boolean) =>
    ["quality", workspaceId, "gauge-types", includeArchived] as const,
};

export function useGaugeTypes(
  workspaceId: string,
  includeArchived = false,
  enabled = true,
) {
  return useQuery({
    queryKey: gaugeTypeKeys.list(workspaceId, includeArchived),
    queryFn: () => listGaugeTypes(workspaceId, includeArchived),
    enabled: enabled && Boolean(workspaceId),
  });
}
