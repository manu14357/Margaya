import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreatePricingRuleInput,
  createPricingRule,
  deletePricingRule,
  type QuoteCostInput,
  rollUpQuoteCost,
  type UpdatePricingRuleInput,
  updatePricingRule,
} from "@/fetchers/finance/pricing";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { priceKeys } from "@/hooks/queries/customers/use-price-lists";
import { pricingRuleKeys } from "@/hooks/queries/finance/use-pricing-rules";

export function usePricingRuleMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () => {
    // The price a form looks up for a customer follows the rules.
    void queryClient.invalidateQueries({
      queryKey: priceKeys.all(workspaceId),
    });
    return queryClient.invalidateQueries({
      queryKey: pricingRuleKeys.all(workspaceId),
    });
  };
  return {
    create: useMutation({
      mutationFn: (input: CreatePricingRuleInput) =>
        createPricingRule(workspaceId, input),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({
        pricingRuleId,
        input,
      }: {
        pricingRuleId: string;
        input: UpdatePricingRuleInput;
      }) => updatePricingRule(workspaceId, pricingRuleId, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (pricingRuleId: string) =>
        deletePricingRule(workspaceId, pricingRuleId),
      onSuccess,
    }),
  };
}

/** Works out a draft quote's costs; the quote refetches either way. */
export function useRollUpQuoteCost(workspaceId: string, quoteId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: QuoteCostInput) =>
      rollUpQuoteCost({ workspaceId, quoteId }, input),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.history("sales_quote", quoteId),
      });
      return queryClient.invalidateQueries({
        queryKey: ["sales", workspaceId],
      });
    },
  });
}
