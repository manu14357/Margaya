import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  importOpenOrders,
  type OpenOrderKind,
  type OrderImportInput,
} from "@/fetchers/record-import/open-orders";
import { workOrderKeys } from "@/hooks/queries/production/use-work-orders";
import { orderKeys } from "@/hooks/queries/purchasing/use-orders";
import { salesOrderKeys } from "@/hooks/queries/sales/use-sales-orders";

/** Checks or imports a file of open orders; an import refreshes the list. */
export function useOpenOrderImport(workspaceId: string, kind: OpenOrderKind) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: OrderImportInput) =>
      importOpenOrders(workspaceId, kind, input),
    onSuccess: async (report) => {
      if (!report.committed) return;
      const queryKey =
        kind === "sales"
          ? salesOrderKeys.all(workspaceId)
          : kind === "purchase"
            ? orderKeys.all(workspaceId)
            : workOrderKeys.all(workspaceId);
      await queryClient.invalidateQueries({ queryKey });
    },
  });
}
