import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CreateTaxCodeInput,
  createTaxCode,
  deleteTaxCode,
  listTaxCodes,
  type UpdateTaxCodeInput,
  updateTaxCode,
} from "@/fetchers/finance/tax-codes";

// Under ["finance", workspaceId, "tax-codes"]: the TAX_CODES_UPDATED hint
// refetches every list, the purchase-side list of the bills included.
export const taxCodeKeys = {
  all: (workspaceId: string) => ["finance", workspaceId, "tax-codes"],
};

export function useTaxCodes(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: taxCodeKeys.all(workspaceId),
    queryFn: () => listTaxCodes(workspaceId),
    enabled: enabled && Boolean(workspaceId),
    staleTime: 60_000,
  });
}

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: taxCodeKeys.all(workspaceId) });
}

export function useCreateTaxCode(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: CreateTaxCodeInput) =>
      createTaxCode(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useUpdateTaxCode(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { taxCodeId: string; patch: UpdateTaxCodeInput }) =>
      updateTaxCode(workspaceId, input.taxCodeId, input.patch),
    onSuccess: refresh,
  });
}

export function useDeleteTaxCode(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (taxCodeId: string) => deleteTaxCode(workspaceId, taxCodeId),
    onSuccess: refresh,
  });
}
