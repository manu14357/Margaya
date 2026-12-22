import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type CancelContractInput,
  type CreateContractInput,
  cancelContract,
  createContract,
  deleteContract,
  invoiceContract,
  type RenewContractInput,
  renewContract,
  restartContract,
  type UpdateContractInput,
  updateContract,
} from "@/fetchers/service/contracts";
import {
  createReturnLimit,
  deleteReturnLimit,
  makeReturnDocument,
  type ReturnLimitInput,
  removeJobSignature,
  removeVan,
  type SetVanInput,
  type SignJobInput,
  setVan,
  signJob,
  updateReturnLimit,
} from "@/fetchers/service/field";
import {
  type CreatePlanInput,
  createPlan,
  deletePlan,
  type MeterInput,
  readMeter,
  runPlan,
  type UpdatePlanInput,
  updatePlan,
} from "@/fetchers/service/plans";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { contractKeys } from "@/hooks/queries/service/use-contracts";

/** Everything under ["service", workspaceId] and the record cards. */
function useServiceChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [["service", workspaceId], appRecordKeys.all]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

export function useCreateContract(workspaceId: string) {
  return useMutation({
    mutationFn: (input: CreateContractInput) =>
      createContract(workspaceId, input),
    onSuccess: useServiceChanged(workspaceId),
  });
}

export function useContractMutations(workspaceId: string, contractId: string) {
  const queryClient = useQueryClient();
  const changed = useServiceChanged(workspaceId);
  const ref = { workspaceId, contractId };
  const onSuccess = (contract: unknown) => {
    queryClient.setQueryData(
      contractKeys.one(workspaceId, contractId),
      contract,
    );
    changed();
  };
  return {
    update: useMutation({
      mutationFn: (input: UpdateContractInput) => updateContract(ref, input),
      onSuccess,
    }),
    renew: useMutation({
      mutationFn: (input: RenewContractInput) => renewContract(ref, input),
      onSuccess,
    }),
    cancel: useMutation({
      mutationFn: (input: CancelContractInput) => cancelContract(ref, input),
      onSuccess,
    }),
    restart: useMutation({
      mutationFn: () => restartContract(ref),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: () => deleteContract(ref),
      onSuccess: changed,
    }),
    invoice: useMutation({
      mutationFn: () => invoiceContract(ref),
      onSuccess: () => {
        changed();
        // The draft shows in Sales at once.
        void queryClient.invalidateQueries({
          queryKey: ["sales", workspaceId],
        });
      },
    }),
  };
}

export function usePlanMutations(workspaceId: string) {
  const changed = useServiceChanged(workspaceId);
  return {
    create: useMutation({
      mutationFn: (input: CreatePlanInput) => createPlan(workspaceId, input),
      onSuccess: changed,
    }),
    update: useMutation({
      mutationFn: ({
        planId,
        input,
      }: {
        planId: string;
        input: UpdatePlanInput;
      }) => updatePlan({ workspaceId, planId }, input),
      onSuccess: changed,
    }),
    remove: useMutation({
      mutationFn: (planId: string) => deletePlan({ workspaceId, planId }),
      onSuccess: changed,
    }),
    run: useMutation({
      mutationFn: (planId: string) => runPlan({ workspaceId, planId }),
      onSuccess: changed,
    }),
    meter: useMutation({
      mutationFn: ({ unitId, input }: { unitId: string; input: MeterInput }) =>
        readMeter({ workspaceId, unitId }, input),
      onSuccess: changed,
    }),
  };
}

export function useSignatureMutations(workspaceId: string, jobId: string) {
  const changed = useServiceChanged(workspaceId);
  const ref = { workspaceId, jobId };
  return {
    sign: useMutation({
      mutationFn: (input: SignJobInput) =>
        signJob(ref, input, `sign-${crypto.randomUUID()}`),
      onSuccess: changed,
    }),
    remove: useMutation({
      mutationFn: () => removeJobSignature(ref),
      onSuccess: changed,
    }),
  };
}

export function useFieldSettingsMutations(workspaceId: string) {
  const changed = useServiceChanged(workspaceId);
  return {
    setVan: useMutation({
      mutationFn: ({ userId, input }: { userId: string; input: SetVanInput }) =>
        setVan({ workspaceId, userId }, input),
      onSuccess: changed,
    }),
    removeVan: useMutation({
      mutationFn: (userId: string) => removeVan({ workspaceId, userId }),
      onSuccess: changed,
    }),
    createLimit: useMutation({
      mutationFn: (input: ReturnLimitInput) =>
        createReturnLimit(workspaceId, input),
      onSuccess: changed,
    }),
    updateLimit: useMutation({
      mutationFn: ({
        limitId,
        input,
      }: {
        limitId: string;
        input: ReturnLimitInput;
      }) => updateReturnLimit({ workspaceId, limitId }, input),
      onSuccess: changed,
    }),
    removeLimit: useMutation({
      mutationFn: (limitId: string) =>
        deleteReturnLimit({ workspaceId, limitId }),
      onSuccess: changed,
    }),
  };
}

export function useReturnDocument(workspaceId: string, returnId: string) {
  const queryClient = useQueryClient();
  const changed = useServiceChanged(workspaceId);
  return useMutation({
    mutationFn: (kind: "credit-note" | "replacement-order") =>
      makeReturnDocument({ workspaceId, returnId }, kind),
    onSuccess: () => {
      changed();
      // The credit note or order shows in Sales at once.
      void queryClient.invalidateQueries({ queryKey: ["sales", workspaceId] });
    },
  });
}
