import {
  type QueryKey,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type BulkUpdateInput,
  bulkUpdateListRows,
  type CreateListViewInput,
  createListView,
  deleteListView,
  type ListKey,
  type UpdateListViewInput,
  updateListView,
} from "@/fetchers/list-view/list-view";
import { listViewKeys } from "@/hooks/queries/list-view/use-list-views";

export function useListViewMutations(workspaceId: string, list: ListKey) {
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: listViewKeys.list(workspaceId, list),
    });
  return {
    create: useMutation({
      mutationFn: (input: Omit<CreateListViewInput, "list">) =>
        createListView(workspaceId, { ...input, list }),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: ({
        viewId,
        ...input
      }: UpdateListViewInput & { viewId: string }) =>
        updateListView(workspaceId, viewId, input),
      onSuccess: refresh,
    }),
    remove: useMutation({
      mutationFn: (viewId: string) => deleteListView(workspaceId, viewId),
      onSuccess: refresh,
    }),
  };
}

/** Bulk "change one field"; refetches the list's own queries afterwards. */
export function useBulkUpdateRows(
  workspaceId: string,
  list: ListKey,
  invalidate: QueryKey,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Omit<BulkUpdateInput, "list">) =>
      bulkUpdateListRows(workspaceId, { ...input, list }),
    // Even a partly refused change moved some rows.
    onSettled: () => queryClient.invalidateQueries({ queryKey: invalidate }),
  });
}
