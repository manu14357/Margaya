import { useQuery } from "@tanstack/react-query";
import { listSites } from "@/fetchers/site/site";

export const siteKeys = {
  all: (workspaceId: string) => ["sites", workspaceId] as const,
  list: (workspaceId: string, includeArchived: boolean) =>
    ["sites", workspaceId, { includeArchived }] as const,
};

/** The workspace's sites; archived ones only when asked (settings page). */
export function useSites(
  workspaceId: string | undefined,
  includeArchived = false,
) {
  return useQuery({
    queryKey: siteKeys.list(workspaceId ?? "", includeArchived),
    queryFn: () => listSites(workspaceId ?? "", includeArchived),
    enabled: Boolean(workspaceId),
  });
}
