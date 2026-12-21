import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CreateScarInput,
  closeScar,
  createScar,
  type DecideScarInput,
  decideScar,
  deleteScar,
  type ScarDetail,
  sendScar,
  setIssueSupplier,
  type UpdateScarInput,
  updateScar,
} from "@/fetchers/quality/supplier-quality";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { supplierQualityKeys } from "@/hooks/queries/quality/use-supplier-quality";

/** Names the supplier an NCR is about, or clears it. */
export function useSetIssueSupplier(workspaceId: string, issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "issue-supplier", issueId],
    mutationFn: (supplierId: string | null) =>
      setIssueSupplier(issueId, supplierId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["quality", workspaceId] }),
  });
}

export function useCreateScar(workspaceId: string, issueId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateScarInput) => createScar(issueId, body),
    onSuccess: (scar) => {
      queryClient.setQueryData(
        supplierQualityKeys.scar(workspaceId, scar.id),
        scar,
      );
      return queryClient.invalidateQueries({
        queryKey: supplierQualityKeys.scars(workspaceId),
      });
    },
  });
}

/** A write on one SCAR that answers the SCAR. */
function useScarMutation<V>(
  workspaceId: string,
  scarId: string,
  run: (variables: V) => Promise<ScarDetail>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "scars", scarId],
    // One after the other, so the last change made is the one that stays.
    scope: { id: `scar-${scarId}` },
    mutationFn: run,
    onSuccess: (scar) => {
      queryClient.setQueryData(
        supplierQualityKeys.scar(workspaceId, scarId),
        scar,
      );
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record("supplier_car", scarId),
      });
      return queryClient.invalidateQueries({
        queryKey: ["quality", workspaceId, "scars", "list"],
      });
    },
  });
}

export const useUpdateScar = (workspaceId: string, scarId: string) =>
  useScarMutation(workspaceId, scarId, (body: UpdateScarInput) =>
    updateScar(scarId, body),
  );
export const useSendScar = (workspaceId: string, scarId: string) =>
  useScarMutation(workspaceId, scarId, () => sendScar(scarId));
export const useDecideScar = (workspaceId: string, scarId: string) =>
  useScarMutation(workspaceId, scarId, (body: DecideScarInput) =>
    decideScar(scarId, body),
  );
export const useCloseScar = (workspaceId: string, scarId: string) =>
  useScarMutation(workspaceId, scarId, () => closeScar(scarId));

export function useDeleteScar(workspaceId: string, scarId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteScar(scarId),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: supplierQualityKeys.scar(workspaceId, scarId),
      });
      return queryClient.invalidateQueries({
        queryKey: supplierQualityKeys.scars(workspaceId),
      });
    },
  });
}
