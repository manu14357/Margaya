import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getDocument,
  getInventorySettings,
  listDocuments,
  listReasons,
  listSiteSettings,
  listStorageRules,
  type StockDocumentQuery,
} from "@/fetchers/inventory/documents";

// Every key starts with ["inventory", workspaceId], the prefix an inventory
// hint refreshes, so two people on one document see each other's moves.

const PAGE = "50";

export const documentKeys = {
  all: (workspaceId: string) => ["inventory", workspaceId] as const,
  list: (workspaceId: string, query: StockDocumentQuery) =>
    ["inventory", workspaceId, "documents", query] as const,
  document: (workspaceId: string, documentId: string) =>
    ["inventory", workspaceId, "document", documentId] as const,
  settings: (workspaceId: string) =>
    ["inventory", workspaceId, "settings"] as const,
  siteSettings: (workspaceId: string) =>
    ["inventory", workspaceId, "site-settings"] as const,
  reasons: (workspaceId: string) =>
    ["inventory", workspaceId, "reasons"] as const,
  rules: (workspaceId: string) =>
    ["inventory", workspaceId, "storage-rules"] as const,
};

export type DocumentFilters = Pick<
  StockDocumentQuery,
  "q" | "kind" | "status" | "siteId" | "itemId" | "waiting" | "from" | "to"
>;

export function useStockDocuments(
  workspaceId: string,
  filters: DocumentFilters,
) {
  const query: StockDocumentQuery = {
    ...Object.fromEntries(
      Object.entries(filters).filter(([, value]) => Boolean(value)),
    ),
    limit: PAGE,
  };
  return useInfiniteQuery({
    queryKey: documentKeys.list(workspaceId, query),
    queryFn: ({ pageParam }) =>
      listDocuments(workspaceId, {
        ...query,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
  });
}

export function useStockDocument(workspaceId: string, documentId: string) {
  return useQuery({
    queryKey: documentKeys.document(workspaceId, documentId),
    queryFn: () => getDocument(workspaceId, documentId),
    enabled: Boolean(workspaceId && documentId),
  });
}

export function useInventorySettings(workspaceId: string) {
  return useQuery({
    queryKey: documentKeys.settings(workspaceId),
    queryFn: () => getInventorySettings(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function useInventorySiteSettings(workspaceId: string) {
  return useQuery({
    queryKey: documentKeys.siteSettings(workspaceId),
    queryFn: () => listSiteSettings(workspaceId),
    enabled: Boolean(workspaceId),
  });
}

export function useStockReasons(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: documentKeys.reasons(workspaceId),
    queryFn: () => listReasons(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useStorageRules(workspaceId: string) {
  return useQuery({
    queryKey: documentKeys.rules(workspaceId),
    queryFn: () => listStorageRules(workspaceId),
    enabled: Boolean(workspaceId),
  });
}
