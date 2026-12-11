import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  type CountLinesQuery,
  type CountListQuery,
  getCount,
  getFloorBin,
  getFloorItem,
  listCountLines,
  listCounts,
} from "@/fetchers/inventory/counts";

// Every key starts with ["inventory", workspaceId], the prefix an inventory
// hint refreshes, so people counting together see each other's results.

const PAGE = "50";

export const countKeys = {
  all: (workspaceId: string) => ["inventory", workspaceId] as const,
  list: (workspaceId: string, query: Omit<CountListQuery, "cursor">) =>
    ["inventory", workspaceId, "counts", query] as const,
  count: (workspaceId: string, countId: string) =>
    ["inventory", workspaceId, "count", countId] as const,
  lines: (
    workspaceId: string,
    countId: string,
    query: Omit<CountLinesQuery, "cursor">,
  ) => ["inventory", workspaceId, "count", countId, "lines", query] as const,
  floorBin: (workspaceId: string, binId: string) =>
    ["inventory", workspaceId, "floor", "bin", binId] as const,
  floorItem: (workspaceId: string, itemId: string) =>
    ["inventory", workspaceId, "floor", "item", itemId] as const,
};

export function useCounts(
  workspaceId: string,
  filters: { q?: string; status?: CountListQuery["status"]; siteId?: string },
  enabled = true,
) {
  const query = {
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.status ? { status: filters.status } : {}),
    ...(filters.siteId ? { siteId: filters.siteId } : {}),
    limit: PAGE,
  };
  return useInfiniteQuery({
    queryKey: countKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) =>
      listCounts(workspaceId, {
        ...query,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useCount(workspaceId: string, countId: string) {
  return useQuery({
    queryKey: countKeys.count(workspaceId, countId),
    queryFn: () => getCount(workspaceId, countId),
    enabled: Boolean(workspaceId && countId),
  });
}

export function useCountLines(
  workspaceId: string,
  countId: string,
  filters: { q?: string; binId?: string; view?: CountLinesQuery["view"] },
  enabled = true,
) {
  const query = {
    ...(filters.q ? { q: filters.q } : {}),
    ...(filters.binId ? { binId: filters.binId } : {}),
    ...(filters.view && filters.view !== "all" ? { view: filters.view } : {}),
    limit: PAGE,
  };
  return useInfiniteQuery({
    queryKey: countKeys.lines(workspaceId, countId, query),
    queryFn: ({ pageParam }) =>
      listCountLines(workspaceId, countId, {
        ...query,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(workspaceId && countId),
  });
}

export function useFloorBin(workspaceId: string, binId: string | null) {
  return useQuery({
    queryKey: countKeys.floorBin(workspaceId, binId ?? ""),
    queryFn: () => getFloorBin(workspaceId, binId ?? ""),
    enabled: Boolean(binId),
  });
}

export function useFloorItem(workspaceId: string, itemId: string | null) {
  return useQuery({
    queryKey: countKeys.floorItem(workspaceId, itemId ?? ""),
    queryFn: () => getFloorItem(workspaceId, itemId ?? ""),
    enabled: Boolean(itemId),
  });
}
