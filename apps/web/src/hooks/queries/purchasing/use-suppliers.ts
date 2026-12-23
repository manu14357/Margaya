import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getSupplier,
  getSupplierPerformance,
  listItemSuppliers,
  listSupplierItems,
  listSuppliers,
  type PerformanceMonths,
  SUPPLIER_ITEMS_PAGE,
  type SupplierListQuery,
} from "@/fetchers/purchasing/suppliers";

// Every Purchasing key starts with ["purchasing", workspaceId]: the
// PURCHASING_CHANGED hint refetches whatever is open under it.

export const supplierKeys = {
  all: (workspaceId: string) => ["purchasing", workspaceId, "suppliers"],
  list: (workspaceId: string, query: SupplierListQuery) => [
    ...supplierKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, supplierId: string) => [
    ...supplierKeys.all(workspaceId),
    "one",
    supplierId,
  ],
  items: (workspaceId: string, supplierId: string, q: string) => [
    ...supplierKeys.all(workspaceId),
    "items",
    supplierId,
    q,
  ],
  ofItem: (workspaceId: string, itemId: string) => [
    ...supplierKeys.all(workspaceId),
    "of-item",
    itemId,
  ],
  performance: (
    workspaceId: string,
    supplierId: string,
    months: PerformanceMonths,
  ) => [...supplierKeys.all(workspaceId), "performance", supplierId, months],
};

export function useSuppliers(workspaceId: string, query: SupplierListQuery) {
  return useInfiniteQuery({
    queryKey: supplierKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) =>
      listSuppliers(workspaceId, query, { cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

/** The picker's first matches; more typing narrows them. */
export function useSupplierOptions(
  workspaceId: string,
  query: SupplierListQuery,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...supplierKeys.list(workspaceId, query), "options"],
    queryFn: () => listSuppliers(workspaceId, query, { limit: 30 }),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useSupplier(workspaceId: string, supplierId: string | null) {
  return useQuery({
    queryKey: supplierKeys.one(workspaceId, supplierId ?? ""),
    queryFn: () => getSupplier(workspaceId, supplierId ?? ""),
    enabled: Boolean(workspaceId && supplierId),
  });
}

export function useSupplierItems(
  workspaceId: string,
  supplierId: string,
  q: string,
) {
  return useInfiniteQuery({
    queryKey: supplierKeys.items(workspaceId, supplierId, q),
    queryFn: ({ pageParam }) =>
      listSupplierItems({ workspaceId, supplierId }, { q, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0);
      return last.items.length === SUPPLIER_ITEMS_PAGE && loaded < last.total
        ? loaded
        : undefined;
    },
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId && supplierId),
  });
}

export function useItemSuppliers(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: supplierKeys.ofItem(workspaceId, itemId),
    queryFn: () => listItemSuppliers(workspaceId, itemId),
    enabled: enabled && Boolean(workspaceId && itemId),
  });
}

export function useSupplierPerformance(
  workspaceId: string,
  supplierId: string,
  months: PerformanceMonths,
) {
  return useQuery({
    queryKey: supplierKeys.performance(workspaceId, supplierId, months),
    queryFn: () => getSupplierPerformance(workspaceId, supplierId, months),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId && supplierId),
  });
}
