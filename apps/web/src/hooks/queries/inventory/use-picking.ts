import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { StockDocument } from "@/fetchers/inventory/documents";
import {
  assignPickingList,
  type CreatePickingListInput,
  createPickingList,
  listPickingLists,
  type PickingListQuery,
  type SetPickingLineInput,
  setPickingLine,
} from "@/fetchers/inventory/picking";
import { documentKeys } from "./use-documents";

export const pickingKeys = {
  list: (workspaceId: string, query: PickingListQuery) =>
    ["inventory", workspaceId, "picking", query] as const,
};

export function usePickingLists(workspaceId: string, query: PickingListQuery) {
  return useQuery({
    queryKey: pickingKeys.list(workspaceId, query),
    queryFn: () => listPickingLists(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

/** A write answers with the document; every Inventory screen refreshes. */
function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return (document?: StockDocument) => {
    if (document) {
      queryClient.setQueryData(
        documentKeys.document(workspaceId, document.id),
        document,
      );
    }
    return queryClient.invalidateQueries({
      queryKey: documentKeys.all(workspaceId),
    });
  };
}

export function useCreatePickingList(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: CreatePickingListInput) =>
      createPickingList(workspaceId, input),
    onSuccess: () => {
      void refresh();
    },
  });
}

export function usePickingActions(workspaceId: string, documentId: string) {
  const refresh = useRefresh(workspaceId);
  const onSuccess = (document: StockDocument) => {
    void refresh(document);
  };
  return {
    assign: useMutation({
      mutationFn: (assigneeId: string | null) =>
        assignPickingList(workspaceId, documentId, assigneeId),
      onSuccess,
    }),
    line: useMutation({
      mutationFn: ({
        lineId,
        ...input
      }: SetPickingLineInput & { lineId: string }) =>
        setPickingLine(workspaceId, documentId, lineId, input),
      onSuccess,
    }),
  };
}
