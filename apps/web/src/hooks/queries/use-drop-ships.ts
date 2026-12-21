import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CreateDropShipInput,
  createDropShip,
  listPurchaseOrderDropShips,
  listSalesOrderDropShips,
  type ReceiveDropShipInput,
  receiveDropShip,
} from "@/fetchers/drop-ship";
import { orderKeys } from "@/hooks/queries/purchasing/use-orders";
import { salesOrderKeys } from "@/hooks/queries/sales/use-sales-orders";

// Under each order's own key: a SALES_CHANGED or PURCHASING_CHANGED hint
// refreshes them with the order (lib/workspace-realtime.ts).
const salesKey = (workspaceId: string, orderId: string) => [
  ...salesOrderKeys.one(workspaceId, orderId),
  "drop-ships",
];
const purchaseKey = (workspaceId: string, orderId: string) => [
  ...orderKeys.one(workspaceId, orderId),
  "drop-ships",
];

export function useSalesOrderDropShips(
  workspaceId: string,
  orderId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: salesKey(workspaceId, orderId),
    queryFn: () => listSalesOrderDropShips({ workspaceId, orderId }),
    enabled,
  });
}

export function usePurchaseOrderDropShips(
  workspaceId: string,
  orderId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: purchaseKey(workspaceId, orderId),
    queryFn: () => listPurchaseOrderDropShips({ workspaceId, orderId }),
    enabled,
  });
}

/** Both sides change: the sales order, the purchase orders and stock. */
function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({
      queryKey: salesOrderKeys.all(workspaceId),
    });
    void queryClient.invalidateQueries({
      queryKey: orderKeys.all(workspaceId),
    });
    void queryClient.invalidateQueries({ queryKey: ["inventory"] });
  };
}

export function useCreateDropShip(workspaceId: string, orderId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: CreateDropShipInput) =>
      createDropShip({ workspaceId, orderId }, input),
    onSuccess: refresh,
  });
}

export function useReceiveDropShip(workspaceId: string, orderId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: ReceiveDropShipInput) =>
      receiveDropShip({ workspaceId, orderId }, input),
    onSuccess: refresh,
  });
}
