import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  checkRelease,
  getEmailDraft,
  getLineDefaults,
  getOrder,
  getPurchasingDashboard,
  listOrderRevisions,
  listOrders,
  type OrderListQuery,
  previewOrderPrices,
} from "@/fetchers/purchasing/orders";

// Keys start with ["purchasing", workspaceId], so the PURCHASING_CHANGED
// hint refetches whatever is open.
export const orderKeys = {
  all: (workspaceId: string) => ["purchasing", workspaceId, "orders"],
  list: (workspaceId: string, query: OrderListQuery) => [
    ...orderKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, orderId: string) => [
    ...orderKeys.all(workspaceId),
    "one",
    orderId,
  ],
};

export function useOrders(workspaceId: string, query: OrderListQuery) {
  return useQuery({
    queryKey: orderKeys.list(workspaceId, query),
    queryFn: () => listOrders(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useOrder(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: orderKeys.one(workspaceId, orderId),
    queryFn: () => getOrder({ workspaceId, orderId }),
    enabled: Boolean(workspaceId && orderId),
    // Receipts and approvals also change it from outside Purchasing.
    refetchOnMount: "always",
  });
}

export function useOrderRevisions(workspaceId: string, orderId: string) {
  return useQuery({
    queryKey: [...orderKeys.one(workspaceId, orderId), "revisions"],
    queryFn: () => listOrderRevisions({ workspaceId, orderId }),
    enabled: Boolean(workspaceId && orderId),
  });
}

/** What would stop a release, and which approval covers it. */
export function useReleaseCheck(
  workspaceId: string,
  orderId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...orderKeys.one(workspaceId, orderId), "release"],
    queryFn: () => checkRelease({ workspaceId, orderId }),
    enabled,
    gcTime: 0,
  });
}

export function useOrderPriceChanges(
  workspaceId: string,
  orderId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...orderKeys.one(workspaceId, orderId), "price-changes"],
    queryFn: () => previewOrderPrices({ workspaceId, orderId }),
    enabled,
    gcTime: 0,
  });
}

export function useLineDefaults(
  workspaceId: string,
  orderId: string,
  query: { itemId: string; quantity?: string; unitId?: string } | null,
) {
  return useQuery({
    queryKey: [...orderKeys.one(workspaceId, orderId), "defaults", query],
    queryFn: () =>
      getLineDefaults(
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

export function useEmailDraft(
  workspaceId: string,
  orderId: string,
  locale: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...orderKeys.one(workspaceId, orderId), "email", locale],
    queryFn: () => getEmailDraft({ workspaceId, orderId }, locale),
    enabled,
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function usePurchasingDashboard(workspaceId: string, months: number) {
  return useQuery({
    queryKey: ["purchasing", workspaceId, "dashboard", months],
    queryFn: () => getPurchasingDashboard(workspaceId, months),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}
