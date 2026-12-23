import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type ApplyReworkInput,
  acceptNewerInstruction,
  addReworkRouting,
  applyRework,
  cancelBatch,
  cancelMaterialRequest,
  cancelOutside,
  convertUnit,
  createBatch,
  type DeliverInput,
  deleteReworkRouting,
  deliverMaterialRequest,
  type FinishBatchInput,
  finishBatch,
  type RequestMaterialInput,
  type ReworkRoutingInput,
  removeSupplierProcess,
  requestMaterial,
  reversePartScrap,
  type ScrapPartsInput,
  type SendOutsideInput,
  type SupplierProcessInput,
  scrapParts,
  sendOutside,
  setSupplierProcess,
  startBatch,
  updateReworkRouting,
} from "@/fetchers/production/extras";
import { extrasKeys } from "@/hooks/queries/production/use-extras";

// Every production write refreshes ["production", workspaceId]: the
// order, its operations, the floor and the lists all move together.

function useRefreshProduction(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: ["production", workspaceId] });
}

type Ref = { workspaceId: string; operationId: string };

export function useAcceptInstruction(ref: Ref) {
  const refresh = useRefreshProduction(ref.workspaceId);
  return useMutation({
    mutationFn: () => acceptNewerInstruction(ref),
    onSuccess: refresh,
  });
}

export function useApplyRework(ref: Ref) {
  const refresh = useRefreshProduction(ref.workspaceId);
  return useMutation({
    mutationFn: ({
      reworkId,
      key,
      ...input
    }: ApplyReworkInput & { reworkId: string; key?: string }) =>
      applyRework({ ...ref, reworkId }, input, key),
    onSuccess: refresh,
  });
}

export function useSendOutside(ref: Ref) {
  const queryClient = useQueryClient();
  const refresh = useRefreshProduction(ref.workspaceId);
  return useMutation({
    mutationFn: (input: SendOutsideInput) => sendOutside(ref, input),
    onSuccess: () => {
      void refresh();
      void queryClient.invalidateQueries({
        queryKey: ["purchasing", ref.workspaceId],
      });
    },
  });
}

export function useCancelOutside(ref: Ref) {
  const refresh = useRefreshProduction(ref.workspaceId);
  return useMutation({
    mutationFn: () => cancelOutside(ref),
    onSuccess: refresh,
  });
}

export function useScrapParts(ref: Ref) {
  const refresh = useRefreshProduction(ref.workspaceId);
  return useMutation({
    mutationFn: ({ key, ...input }: ScrapPartsInput & { key?: string }) =>
      scrapParts(ref, input, key),
    onSuccess: refresh,
  });
}

export function useReversePartScrap(workspaceId: string, orderId: string) {
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: (scrapId: string) =>
      reversePartScrap(workspaceId, orderId, scrapId),
    onSuccess: refresh,
  });
}

export function useCreateBatch(workspaceId: string) {
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: (input: { operationIds: string[]; note?: string | null }) =>
      createBatch(workspaceId, input),
    onSuccess: refresh,
  });
}

export function useStartBatch(workspaceId: string) {
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: ({
      batchId,
      acknowledgedWarnings,
    }: {
      batchId: string;
      acknowledgedWarnings?: string[];
    }) => startBatch(workspaceId, batchId, acknowledgedWarnings),
    onSuccess: refresh,
  });
}

export function useFinishBatch(workspaceId: string) {
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: ({
      batchId,
      ...input
    }: FinishBatchInput & { batchId: string }) =>
      finishBatch(workspaceId, batchId, input),
    onSuccess: refresh,
  });
}

export function useCancelBatch(workspaceId: string) {
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: (batchId: string) => cancelBatch(workspaceId, batchId),
    onSuccess: refresh,
  });
}

export function useRequestMaterial(ref: Ref) {
  const refresh = useRefreshProduction(ref.workspaceId);
  return useMutation({
    mutationFn: ({ key, ...input }: RequestMaterialInput & { key?: string }) =>
      requestMaterial(ref, input, key),
    onSuccess: refresh,
  });
}

export function useDeliverMaterialRequest(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: ({
      requestId,
      ...input
    }: DeliverInput & { requestId: string }) =>
      deliverMaterialRequest(workspaceId, requestId, input),
    onSuccess: () => {
      void refresh();
      void queryClient.invalidateQueries({
        queryKey: ["inventory", workspaceId],
      });
    },
  });
}

export function useCancelMaterialRequest(workspaceId: string) {
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: ({
      requestId,
      reason,
    }: {
      requestId: string;
      reason: string | null;
    }) => cancelMaterialRequest(workspaceId, requestId, reason),
    onSuccess: refresh,
  });
}

export function useConvertUnit(workspaceId: string) {
  const queryClient = useQueryClient();
  const refresh = useRefreshProduction(workspaceId);
  return useMutation({
    mutationFn: ({
      lotId,
      ...input
    }: {
      lotId: string;
      toItemId: string;
      reasonId?: string | null;
      note?: string | null;
      acknowledgedWarnings?: string[];
    }) => convertUnit(workspaceId, lotId, input),
    onSuccess: () => {
      void refresh();
      void queryClient.invalidateQueries({
        queryKey: ["inventory", workspaceId],
      });
      void queryClient.invalidateQueries({ queryKey: ["lots", workspaceId] });
    },
  });
}

export function useSetSupplierProcess(workspaceId: string, supplierId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      processId,
      ...input
    }: SupplierProcessInput & { processId: string }) =>
      setSupplierProcess(workspaceId, supplierId, processId, input),
    onSuccess: (data) => {
      queryClient.setQueryData(
        extrasKeys.supplierProcesses(workspaceId, supplierId),
        data,
      );
      void queryClient.invalidateQueries({
        queryKey: ["purchasing", workspaceId, "process-suppliers"],
      });
    },
  });
}

export function useRemoveSupplierProcess(
  workspaceId: string,
  supplierId: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (processId: string) =>
      removeSupplierProcess(workspaceId, supplierId, processId),
    onSuccess: (data) => {
      queryClient.setQueryData(
        extrasKeys.supplierProcesses(workspaceId, supplierId),
        data,
      );
      void queryClient.invalidateQueries({
        queryKey: ["purchasing", workspaceId, "process-suppliers"],
      });
    },
  });
}

export function useReworkRoutingMutations(
  workspaceId: string,
  methodId: string,
) {
  const queryClient = useQueryClient();
  const save = (data: Awaited<ReturnType<typeof addReworkRouting>>) =>
    queryClient.setQueryData(extrasKeys.reworks(workspaceId, methodId), data);
  return {
    add: useMutation({
      mutationFn: (input: ReworkRoutingInput) =>
        addReworkRouting(methodId, input),
      onSuccess: save,
    }),
    update: useMutation({
      mutationFn: ({
        reworkId,
        ...input
      }: Partial<ReworkRoutingInput> & { reworkId: string }) =>
        updateReworkRouting(methodId, reworkId, input),
      onSuccess: save,
    }),
    remove: useMutation({
      mutationFn: (reworkId: string) => deleteReworkRouting(methodId, reworkId),
      onSuccess: save,
    }),
  };
}
