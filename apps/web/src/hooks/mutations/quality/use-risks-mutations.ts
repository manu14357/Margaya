import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  addFmeaRow,
  type CreateFmeaInput,
  type CreateFmeaRowInput,
  type CreateRiskInput,
  createFmea,
  createRisk,
  deleteFmea,
  deleteFmeaRow,
  deleteRisk,
  type FmeaDetail,
  type RiskSummary,
  type UpdateFmeaInput,
  type UpdateFmeaRowInput,
  type UpdateRiskInput,
  updateFmea,
  updateFmeaRow,
  updateRisk,
} from "@/fetchers/quality/risks";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { riskKeys } from "@/hooks/queries/quality/use-risks";

export function useCreateRisk(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRiskInput) => createRisk(workspaceId, body),
    onSuccess: (risk) => {
      queryClient.setQueryData(riskKeys.risk(workspaceId, risk.id), risk);
      return queryClient.invalidateQueries({
        queryKey: riskKeys.risks(workspaceId),
      });
    },
  });
}

export function useUpdateRisk(workspaceId: string, riskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "risks", riskId],
    mutationFn: (body: UpdateRiskInput) => updateRisk(riskId, body),
    onSuccess: (risk: RiskSummary) => {
      queryClient.setQueryData(riskKeys.risk(workspaceId, riskId), risk);
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record("risk", riskId),
      });
      return queryClient.invalidateQueries({
        queryKey: ["quality", workspaceId, "risks", "list"],
      });
    },
  });
}

export function useDeleteRisk(workspaceId: string, riskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteRisk(riskId),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: riskKeys.risk(workspaceId, riskId),
      });
      return queryClient.invalidateQueries({
        queryKey: riskKeys.risks(workspaceId),
      });
    },
  });
}

export function useCreateFmea(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateFmeaInput) => createFmea(workspaceId, body),
    onSuccess: (fmea) => {
      queryClient.setQueryData(riskKeys.fmea(workspaceId, fmea.id), fmea);
      return queryClient.invalidateQueries({
        queryKey: riskKeys.fmeas(workspaceId),
      });
    },
  });
}

/** A write on one FMEA that answers the FMEA. */
function useFmeaMutation<V>(
  workspaceId: string,
  fmeaId: string,
  run: (variables: V) => Promise<FmeaDetail>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: ["quality", workspaceId, "fmeas", fmeaId],
    mutationFn: run,
    onSuccess: (fmea) => {
      queryClient.setQueryData(riskKeys.fmea(workspaceId, fmeaId), fmea);
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record("fmea", fmeaId),
      });
      return queryClient.invalidateQueries({
        queryKey: ["quality", workspaceId, "fmeas", "list"],
      });
    },
  });
}

export const useUpdateFmea = (workspaceId: string, fmeaId: string) =>
  useFmeaMutation(workspaceId, fmeaId, (body: UpdateFmeaInput) =>
    updateFmea(fmeaId, body),
  );

export const useAddFmeaRow = (workspaceId: string, fmeaId: string) =>
  useFmeaMutation(workspaceId, fmeaId, (body: CreateFmeaRowInput) =>
    addFmeaRow(fmeaId, body),
  );

export const useUpdateFmeaRow = (workspaceId: string, fmeaId: string) =>
  useFmeaMutation(
    workspaceId,
    fmeaId,
    ({ rowId, ...body }: UpdateFmeaRowInput & { rowId: string }) =>
      updateFmeaRow(fmeaId, rowId, body),
  );

export const useDeleteFmeaRow = (workspaceId: string, fmeaId: string) =>
  useFmeaMutation(workspaceId, fmeaId, (rowId: string) =>
    deleteFmeaRow(fmeaId, rowId),
  );

export function useDeleteFmea(workspaceId: string, fmeaId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteFmea(fmeaId),
    onSuccess: () => {
      queryClient.removeQueries({
        queryKey: riskKeys.fmea(workspaceId, fmeaId),
      });
      return queryClient.invalidateQueries({
        queryKey: riskKeys.fmeas(workspaceId),
      });
    },
  });
}
