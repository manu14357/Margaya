import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  checkSalesOrder,
  getSalesDashboard,
  getSalesItemDemand,
  getSalesOrder,
  getSalesOrderEmailDraft,
  getSalesOrderLineDefaults,
  listSalesOrders,
  type SalesOrderQuery,
} from "@/fetchers/sales/orders";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

// Keys start with ["sales", workspaceId], so the SALES_CHANGED hint
// refetches whatever is open.
export const salesOrderKeys = {
  all: (workspaceId: string) => ["sales", workspaceId, "orders"],
  list: (workspaceId: string, query: SalesOrderQuery) => [
    ...salesOrderKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, orderId: string) => [
    ...salesOrderKeys.all(workspaceId),
    "one",
    orderId,
  ],
};

export function useSalesOrders(workspaceId: string, query: SalesOrderQuery) {
  return useQuery({
    queryKey: salesOrderKeys.list(workspaceId, query),
    queryFn: () => listSalesOrders(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useSalesOrder(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: salesOrderKeys.one(workspaceId, orderId),
    queryFn: () => getSalesOrder({ workspaceId, orderId }),
    enabled: Boolean(workspaceId && orderId),
    // Stock, work orders and tasks also change what it says.
    refetchOnMount: "always",
  });
}

/** What confirming would meet; read when the dialog opens, never cached. */
export function useSalesOrderCheck(
  workspaceId: string,
  orderId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...salesOrderKeys.one(workspaceId, orderId), "check"],
    queryFn: () => checkSalesOrder({ workspaceId, orderId }),
    enabled,
    gcTime: 0,
    staleTime: 0,
  });
}

export function useSalesOrderLineDefaults(
  workspaceId: string,
  orderId: string,
  query: { itemId: string; quantity?: string } | null,
) {
  return useQuery({
    queryKey: [...salesOrderKeys.one(workspaceId, orderId), "defaults", query],
    queryFn: () =>
      getSalesOrderLineDefaults(
        { workspaceId, orderId },
        query as NonNullable<typeof query>,
      ),
    enabled: query !== null,
    placeholderData: (previous, before) =>
      // Another quantity of the same item: keep the old answer meanwhile.
      (before?.queryKey.at(-1) as typeof query)?.itemId === query?.itemId
        ? previous
        : undefined,
  });
}

export function useSalesOrderEmailDraft(
  workspaceId: string,
  orderId: string,
  locale: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...salesOrderKeys.one(workspaceId, orderId), "email", locale],
    queryFn: () => getSalesOrderEmailDraft({ workspaceId, orderId }, locale),
    enabled,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useSalesDashboard(
  workspaceId: string,
  months: number,
  customerId?: string,
) {
  return useQuery({
    queryKey: ["sales", workspaceId, "dashboard", months, customerId ?? null],
    queryFn: () => getSalesDashboard(workspaceId, months, customerId),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

/** What open orders still need of an item; nothing while Sales is off. */
export function useSalesItemDemand(workspaceId: string, itemId: string) {
  const on = useWorkspaceApps(workspaceId).isEnabled("sales");
  const { canReadSalesOrders } = useWorkspacePermission();
  return useQuery({
    queryKey: ["sales", workspaceId, "item-demand", itemId],
    queryFn: () => getSalesItemDemand(workspaceId, itemId),
    enabled: on && canReadSalesOrders() && Boolean(itemId),
  });
}
