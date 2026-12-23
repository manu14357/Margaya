import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { StockDocument } from "@/fetchers/inventory/documents";
import {
  getPickingList,
  type SetPickingLineInput,
} from "@/fetchers/inventory/picking";
import { sendStockOrQueue } from "@/lib/offline-tasks/stock";
import { documentKeys } from "./use-documents";

// The floor Scan page's picking: one list read through the picking route
// (a shared device may read no other stock document), and lines marked one
// at a time, kept on this device while the server can't be reached.

export function usePickingList(workspaceId: string, documentId: string) {
  return useQuery({
    queryKey: documentKeys.document(workspaceId, documentId),
    queryFn: () => getPickingList(workspaceId, documentId),
    enabled: Boolean(workspaceId && documentId),
  });
}

export type FloorPickInput = SetPickingLineInput & {
  lineId: string;
  summary: string;
};

export function usePickLineOrQueue(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    networkMode: "always",
    mutationFn: ({ lineId, summary, ...input }: FloorPickInput) =>
      sendStockOrQueue<"stock.pick", StockDocument>({
        kind: "stock.pick",
        summary,
        payload: { workspaceId, documentId, lineId, input },
        idempotencyKey: input.idempotencyKey,
      }),
    onSuccess: (sent) => {
      if (sent.queued) return;
      queryClient.setQueryData(
        documentKeys.document(workspaceId, documentId),
        sent.data,
      );
      void queryClient.invalidateQueries({
        queryKey: documentKeys.all(workspaceId),
      });
    },
  });
}
