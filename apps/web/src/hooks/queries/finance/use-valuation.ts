import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  getStockValuation,
  type StockValuationQuery,
} from "@/fetchers/finance/valuation";

// Under ["costing", workspaceId, ...]: the costing and finance settings
// hints refetch it with the rest of Costing.
export const valuationKeys = {
  report: (workspaceId: string, query: StockValuationQuery) => [
    "costing",
    workspaceId,
    "valuation",
    query,
  ],
};

export function useStockValuation(
  workspaceId: string,
  query: StockValuationQuery,
) {
  return useQuery({
    queryKey: valuationKeys.report(workspaceId, query),
    queryFn: () => getStockValuation(workspaceId, query),
    placeholderData: keepPreviousData,
    enabled: Boolean(workspaceId),
    // Stock moves elsewhere (Inventory) change it without a costing hint.
    refetchOnMount: "always",
  });
}
