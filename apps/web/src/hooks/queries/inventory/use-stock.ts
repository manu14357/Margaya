import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getItemStock,
  getKanban,
  getLocation,
  getLocationContents,
  type KanbanQuery,
  type LocationQuery,
  listAdoptableLocations,
  listKanban,
  listLocations,
  listMovements,
  listStock,
  type MovementQuery,
  type StockQuery,
} from "@/fetchers/inventory/stock";

// Stock, movements, locations and kanban cards. Every key starts with
// ["inventory", workspaceId], the prefix a stock hint refreshes.

type Paged = { nextCursor: string | null };

/** Drops empty filters, so one view has one cache entry. */
const filled = <T extends object>(filters: T) =>
  Object.fromEntries(
    Object.entries(filters).filter(([, value]) => Boolean(value)),
  ) as T;

function usePages<Page extends Paged>(
  key: readonly unknown[],
  load: (cursor: { cursor?: string }) => Promise<Page>,
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => load(pageParam ? { cursor: pageParam } : {}),
    initialPageParam: "",
    getNextPageParam: (page: Page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: options.enabled ?? true,
  });
}

export function useStockList(
  workspaceId: string,
  filters: Omit<StockQuery, "cursor" | "limit">,
) {
  const query = filled(filters);
  return usePages(["inventory", workspaceId, "stock", query], (cursor) =>
    listStock(workspaceId, { ...query, ...cursor }),
  );
}

export function useItemStock(
  workspaceId: string,
  itemId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: ["inventory", workspaceId, "item-stock", itemId],
    queryFn: () => getItemStock(workspaceId, itemId),
    enabled,
  });
}

export function useMovements(
  workspaceId: string,
  filters: Omit<MovementQuery, "cursor" | "limit">,
  enabled = true,
) {
  const query = filled(filters);
  return usePages(
    ["inventory", workspaceId, "movements", query],
    (cursor) => listMovements(workspaceId, { ...query, ...cursor }),
    { enabled },
  );
}

export function useLocations(
  workspaceId: string,
  filters: Omit<LocationQuery, "cursor" | "limit">,
  enabled = true,
) {
  const query = filled(filters);
  return usePages(
    ["inventory", workspaceId, "locations", query],
    (cursor) => listLocations(workspaceId, { ...query, ...cursor }),
    { enabled },
  );
}

export function useLocation(workspaceId: string, binId: string) {
  return useQuery({
    queryKey: ["inventory", workspaceId, "location", binId],
    queryFn: () => getLocation(workspaceId, binId),
  });
}

export function useLocationContents(
  workspaceId: string,
  binId: string,
  enabled = true,
) {
  return usePages(
    ["inventory", workspaceId, "location", binId, "stock"],
    ({ cursor }) => getLocationContents(workspaceId, binId, cursor),
    { enabled },
  );
}

/** Register locations that do not hold stock yet. */
export function useAdoptableLocations(
  workspaceId: string,
  q: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["inventory", workspaceId, "adoptable", q],
    queryFn: () => listAdoptableLocations(workspaceId, q),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useKanbanCards(
  workspaceId: string,
  filters: Omit<KanbanQuery, "cursor" | "limit">,
) {
  const query = filled(filters);
  return usePages(["inventory", workspaceId, "kanban", query], (cursor) =>
    listKanban(workspaceId, { ...query, ...cursor }),
  );
}

export function useKanbanCard(workspaceId: string, kanbanId: string | null) {
  return useQuery({
    queryKey: ["inventory", workspaceId, "kanban-card", kanbanId],
    queryFn: () => getKanban(workspaceId, kanbanId ?? ""),
    enabled: Boolean(kanbanId),
    retry: false,
  });
}
