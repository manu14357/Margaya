import { useQuery } from "@tanstack/react-query";
import { type ListKey, listListViews } from "@/fetchers/list-view/list-view";

export const listViewKeys = {
  list: (workspaceId: string, list: ListKey) => [
    "list-views",
    workspaceId,
    list,
  ],
};

/** The caller's views of one list plus the shared ones. */
export function useListViews(
  workspaceId: string,
  list: ListKey,
  enabled = true,
) {
  return useQuery({
    queryKey: listViewKeys.list(workspaceId, list),
    queryFn: () => listListViews(workspaceId, list),
    enabled: Boolean(workspaceId) && enabled,
    // Shared views come and go rarely; the menu refetches when opened.
    staleTime: 30_000,
  });
}
