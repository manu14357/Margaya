import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createReason,
  createRule,
  deleteReason,
  deleteRule,
  type SalesReason,
  type SalesRuleInput,
  type UpdateSalesReasonInput,
  type UpdateSalesRuleInput,
  type UpdateSalesSettingsInput,
  updateReason,
  updateRule,
  updateSalesSettings,
} from "@/fetchers/sales/setup";
import { salesKeys } from "@/hooks/queries/sales/use-sales-setup";

export function useUpdateSalesSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSalesSettingsInput) =>
      updateSalesSettings(workspaceId, input),
    onSuccess: (settings) => {
      queryClient.setQueryData(salesKeys.settings(workspaceId), settings);
      // Another pipeline project, other terms: everything open reads again.
      void queryClient.invalidateQueries({
        queryKey: salesKeys.all(workspaceId),
      });
    },
  });
}

/** Every call answers with the whole list. */
export function useSalesReasonMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (list: { reasons: SalesReason[] }) =>
    queryClient.setQueryData(salesKeys.reasons(workspaceId), list);
  return {
    create: useMutation({
      mutationFn: (input: { kind: SalesReason["kind"]; name: string }) =>
        createReason(workspaceId, input),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({
        id,
        input,
      }: {
        id: string;
        input: UpdateSalesReasonInput;
      }) => updateReason(workspaceId, id, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => deleteReason(workspaceId, id),
      onSuccess,
    }),
  };
}

export function useSalesRuleMutations(workspaceId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (list: unknown) =>
    queryClient.setQueryData(salesKeys.rules(workspaceId), list);
  return {
    create: useMutation({
      mutationFn: (input: SalesRuleInput) => createRule(workspaceId, input),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: ({
        id,
        input,
      }: {
        id: string;
        input: UpdateSalesRuleInput;
      }) => updateRule(workspaceId, id, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (id: string) => deleteRule(workspaceId, id),
      onSuccess,
    }),
  };
}
