import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getPurchaseRequest,
  getPurchasingSettings,
  listPurchaseRequests,
  type PurchaseRequestQuery,
  REQUESTS_PAGE,
} from "@/fetchers/purchasing/requests";

export const purchaseRequestKeys = {
  all: (workspaceId: string) => ["purchasing", workspaceId, "requests"],
  list: (workspaceId: string, query: Omit<PurchaseRequestQuery, "offset">) => [
    ...purchaseRequestKeys.all(workspaceId),
    "list",
    query,
  ],
  one: (workspaceId: string, taskId: string) => [
    ...purchaseRequestKeys.all(workspaceId),
    "one",
    taskId,
  ],
};

export const purchasingSettingsKey = (workspaceId: string) => [
  "purchasing",
  workspaceId,
  "settings",
];

export function usePurchaseRequests(
  workspaceId: string,
  query: Omit<PurchaseRequestQuery, "offset">,
) {
  return useInfiniteQuery({
    queryKey: purchaseRequestKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) =>
      listPurchaseRequests(workspaceId, { ...query, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.requests.length, 0);
      return last.requests.length === REQUESTS_PAGE && loaded < last.total
        ? loaded
        : undefined;
    },
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
    // Requests are tasks: a task changed elsewhere sends no Purchasing hint.
    refetchOnMount: "always",
  });
}

export function usePurchaseRequest(workspaceId: string, taskId: string | null) {
  return useQuery({
    queryKey: purchaseRequestKeys.one(workspaceId, taskId ?? ""),
    queryFn: () => getPurchaseRequest(workspaceId, taskId ?? ""),
    enabled: Boolean(workspaceId && taskId),
    refetchOnMount: "always",
  });
}

export function usePurchasingSettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: purchasingSettingsKey(workspaceId),
    queryFn: () => getPurchasingSettings(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}
