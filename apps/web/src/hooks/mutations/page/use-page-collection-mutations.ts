import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreatePageCollectionRequest,
  createPageCollection,
  deletePageCollection,
  type UpdatePageCollectionRequest,
  updatePageCollection,
} from "@/fetchers/page/page-collections";
import { pageCollectionKeys } from "@/hooks/queries/page/use-page-collections";

// The user socket echoes collection changes to this tab too; refreshing here
// keeps the tab current when the socket is down.

export function useCreatePageCollection(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (json: CreatePageCollectionRequest) =>
      createPageCollection(workspaceId, json),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: pageCollectionKeys.all() }),
  });
}

export function useUpdatePageCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      collectionId,
      json,
    }: {
      collectionId: string;
      json: UpdatePageCollectionRequest;
    }) => updatePageCollection(collectionId, json),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: pageCollectionKeys.all() }),
  });
}

export function useDeletePageCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (collectionId: string) => deletePageCollection(collectionId),
    onSuccess: ({ id }) => {
      queryClient.removeQueries({ queryKey: pageCollectionKeys.pages(id) });
      return queryClient.invalidateQueries({
        queryKey: pageCollectionKeys.all(),
      });
    },
  });
}
