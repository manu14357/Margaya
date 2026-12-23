import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getCustomerPrice,
  getItemPrices,
  getPriceList,
  listPriceLists,
  listPrices,
  PRICES_PAGE,
} from "@/fetchers/customers/price-lists";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { customerKeys } from "./use-customers";

// Prices live under the customers keys: the same hint refetches them. Each
// hook asks nothing for a person who may not see sales prices.

export const priceKeys = {
  all: (workspaceId: string) => [...customerKeys.all(workspaceId), "prices"],
  one: (workspaceId: string, priceListId: string) => [
    ...priceKeys.all(workspaceId),
    "one",
    priceListId,
  ],
  ofItem: (workspaceId: string, itemId: string) => [
    ...priceKeys.all(workspaceId),
    "item",
    itemId,
  ],
};

export function usePriceLists(workspaceId: string, enabled = true) {
  const { canReadSalesPrices } = useWorkspacePermission();
  return useQuery({
    queryKey: [...priceKeys.all(workspaceId), "lists"],
    queryFn: () => listPriceLists(workspaceId),
    enabled: enabled && canReadSalesPrices() && Boolean(workspaceId),
  });
}

export function usePriceList(workspaceId: string, priceListId: string) {
  const { canReadSalesPrices } = useWorkspacePermission();
  return useQuery({
    queryKey: priceKeys.one(workspaceId, priceListId),
    queryFn: () => getPriceList({ workspaceId, priceListId }),
    enabled: canReadSalesPrices() && Boolean(workspaceId && priceListId),
  });
}

export function usePriceListItems(
  workspaceId: string,
  priceListId: string,
  q: string,
) {
  const { canReadSalesPrices } = useWorkspacePermission();
  return useInfiniteQuery({
    queryKey: [...priceKeys.one(workspaceId, priceListId), "items", q],
    queryFn: ({ pageParam }) =>
      listPrices({ workspaceId, priceListId }, { q, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return last.items.length === PRICES_PAGE && loaded < last.total
        ? loaded
        : undefined;
    },
    placeholderData: keepPreviousData,
    enabled: canReadSalesPrices() && Boolean(workspaceId && priceListId),
  });
}

/** One item's price in every list. */
export function useItemPrices(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  const { canReadSalesPrices } = useWorkspacePermission();
  return useQuery({
    queryKey: priceKeys.ofItem(workspaceId, itemId),
    queryFn: () => getItemPrices(workspaceId, itemId),
    enabled: enabled && canReadSalesPrices() && Boolean(workspaceId && itemId),
  });
}

/**
 * What a customer pays per unit for a quantity of an item: to fill a price
 * field while someone types a line.
 */
export function useCustomerPrice(
  workspaceId: string,
  ask: {
    customerId: string | null;
    itemId: string | null;
    quantity: string;
    currency?: string;
  },
  enabled = true,
) {
  const { canReadSalesPrices } = useWorkspacePermission();
  const { customerId, itemId, quantity, currency } = ask;
  return useQuery({
    queryKey: [
      ...priceKeys.ofItem(workspaceId, itemId ?? ""),
      "for-customer",
      customerId,
      quantity,
      currency ?? null,
    ],
    queryFn: () =>
      getCustomerPrice(
        { workspaceId, customerId: customerId ?? "" },
        {
          itemId: itemId ?? "",
          quantity,
          ...(currency ? { currency } : {}),
        },
      ),
    placeholderData: keepPreviousData,
    enabled:
      enabled &&
      canReadSalesPrices() &&
      Boolean(workspaceId && customerId && itemId) &&
      Number(quantity) > 0,
  });
}
