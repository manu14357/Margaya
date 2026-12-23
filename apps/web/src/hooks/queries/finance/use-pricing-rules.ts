import { useQuery } from "@tanstack/react-query";
import { listPricingRules } from "@/fetchers/finance/pricing";

export const pricingRuleKeys = {
  all: (workspaceId: string) => ["finance", workspaceId, "pricing-rules"],
};

export function usePricingRules(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: pricingRuleKeys.all(workspaceId),
    queryFn: () => listPricingRules(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}
