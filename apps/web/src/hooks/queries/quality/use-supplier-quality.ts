import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import {
  getScar,
  getSupplierScorecard,
  getSupplierTrend,
  listScars,
  type ScarListQuery,
  type ScorecardPeriod,
} from "@/fetchers/quality/supplier-quality";

// Under ["quality", workspaceId], so the QUALITY_CHANGED hint and every
// Quality mutation refresh them with one prefix.
export const supplierQualityKeys = {
  scars: (workspaceId: string) => ["quality", workspaceId, "scars"] as const,
  scar: (workspaceId: string, scarId: string) =>
    ["quality", workspaceId, "scars", "detail", scarId] as const,
};

export function useScars(
  workspaceId: string,
  query: Omit<ScarListQuery, "cursor">,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: ["quality", workspaceId, "scars", "list", query],
    queryFn: ({ pageParam }) =>
      listScars(workspaceId, {
        ...query,
        ...(pageParam ? { cursor: pageParam } : {}),
      }),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useScar(workspaceId: string, scarId: string) {
  return useQuery({
    queryKey: supplierQualityKeys.scar(workspaceId, scarId),
    queryFn: () => getScar(scarId),
    enabled: Boolean(workspaceId && scarId),
  });
}

export function useSupplierScorecard(
  workspaceId: string,
  query: { period: ScorecardPeriod; date?: string },
) {
  return useQuery({
    queryKey: ["quality", workspaceId, "supplier-scorecard", query],
    queryFn: () => getSupplierScorecard(workspaceId, query),
    enabled: Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useSupplierTrend(
  workspaceId: string,
  supplierId: string | null,
  period: ScorecardPeriod,
) {
  return useQuery({
    queryKey: ["quality", workspaceId, "supplier-trend", supplierId, period],
    queryFn: () => getSupplierTrend(workspaceId, supplierId ?? "", period),
    enabled: Boolean(workspaceId && supplierId),
  });
}
