import { useQuery } from "@tanstack/react-query";
import { listPageTags } from "@/fetchers/page/page-tags";

// ["page-tags", workspaceId]: the workspace's page tags.
export const pageTagKeys = {
  all: () => ["page-tags"] as const,
  list: (workspaceId: string) => ["page-tags", workspaceId] as const,
};

/** The workspace's page tags, by name. */
export function usePageTags(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: pageTagKeys.list(workspaceId),
    queryFn: () => listPageTags(workspaceId),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 60_000,
  });
}
