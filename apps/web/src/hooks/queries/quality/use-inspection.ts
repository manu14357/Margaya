import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  type CreateLotInput,
  type CreatePlanInput,
  cancelLot,
  createInspectionLot,
  createInspectionPlan,
  type DecideLotInput,
  decideLot,
  deleteInspectionPlan,
  getControlPlan,
  getInspectionLot,
  getInspectionPlan,
  type LotDetail,
  type LotListQuery,
  labelSample,
  listInspectionLots,
  listInspectionPlans,
  openLotIssue,
  type PlanDetail,
  type PlanListQuery,
  planStep,
  previewSampling,
  type RecordReadingsInput,
  type ReviewLotInput,
  recordReadings,
  reviewLot,
  type SampleLabelInput,
  type UpdatePlanInput,
  updateInspectionPlan,
} from "@/fetchers/quality/inspection";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { qualityKeys } from "./use-quality";

// Inspection plans and lots live under ["quality", workspaceId, ...] like
// every Quality query, so the QUALITY_CHANGED hint refreshes them too.
export const inspectionKeys = {
  plans: (workspaceId: string, query: PlanListQuery) =>
    ["quality", workspaceId, "inspection-plans", query] as const,
  plan: (workspaceId: string, planId: string) =>
    ["quality", workspaceId, "inspection-plan", planId] as const,
  controlPlan: (workspaceId: string, itemId: string) =>
    ["quality", workspaceId, "control-plan", itemId] as const,
  sampling: (workspaceId: string, query: Record<string, string>) =>
    ["quality", workspaceId, "inspection-sampling", query] as const,
  lots: (workspaceId: string, query: LotListQuery) =>
    ["quality", workspaceId, "inspection-lots", query] as const,
  lot: (workspaceId: string, lotId: string) =>
    ["quality", workspaceId, "inspection-lot", lotId] as const,
};

export function useInspectionPlans(
  workspaceId: string,
  query: PlanListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: inspectionKeys.plans(workspaceId, query),
    queryFn: () => listInspectionPlans(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useInspectionPlan(workspaceId: string, planId: string) {
  return useQuery({
    queryKey: inspectionKeys.plan(workspaceId, planId),
    queryFn: () => getInspectionPlan(planId),
    enabled: Boolean(workspaceId && planId),
  });
}

export function useControlPlan(workspaceId: string, itemId: string) {
  return useQuery({
    queryKey: inspectionKeys.controlPlan(workspaceId, itemId),
    queryFn: () => getControlPlan(workspaceId, itemId),
    enabled: Boolean(workspaceId && itemId),
  });
}

export function useSamplingPreview(
  workspaceId: string,
  query: { lotSize: string; level: string; aql: string } | null,
) {
  return useQuery({
    queryKey: inspectionKeys.sampling(workspaceId, query ?? {}),
    queryFn: () =>
      previewSampling(
        workspaceId,
        query ?? { lotSize: "", level: "", aql: "" },
      ),
    enabled: Boolean(workspaceId && query),
    placeholderData: keepPreviousData,
  });
}

export function useInspectionLots(
  workspaceId: string,
  query: LotListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: inspectionKeys.lots(workspaceId, query),
    queryFn: () => listInspectionLots(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useInspectionLot(workspaceId: string, lotId: string) {
  return useQuery({
    queryKey: inspectionKeys.lot(workspaceId, lotId),
    queryFn: () => getInspectionLot(lotId),
    enabled: Boolean(workspaceId && lotId),
  });
}

// --- mutations -----------------------------------------------------------

/** After a plan write: its fresh detail, the lists and its history. */
function usePlanMutation<V>(
  workspaceId: string,
  run: (variables: V) => Promise<PlanDetail>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (plan) => {
      queryClient.setQueryData(inspectionKeys.plan(workspaceId, plan.id), plan);
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record("inspection_plan", plan.id),
      });
      return queryClient.invalidateQueries({
        queryKey: qualityKeys.all(workspaceId),
        predicate: (query) =>
          !(
            query.queryKey[2] === "inspection-plan" &&
            query.queryKey[3] === plan.id
          ),
      });
    },
  });
}

export function useCreateInspectionPlan(workspaceId: string) {
  return usePlanMutation(workspaceId, (body: CreatePlanInput) =>
    createInspectionPlan(workspaceId, body),
  );
}

export function useUpdateInspectionPlan(workspaceId: string, planId: string) {
  return usePlanMutation(workspaceId, (body: UpdatePlanInput) =>
    updateInspectionPlan(planId, body),
  );
}

export function usePlanStep(workspaceId: string, planId: string) {
  return usePlanMutation(
    workspaceId,
    (step: "activate" | "revise" | "archive") => planStep(planId, step),
  );
}

export function useDeleteInspectionPlan(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (planId: string) => deleteInspectionPlan(planId),
    onSuccess: (_result, planId) => {
      queryClient.removeQueries({
        queryKey: inspectionKeys.plan(workspaceId, planId),
      });
      return queryClient.invalidateQueries({
        queryKey: qualityKeys.all(workspaceId),
      });
    },
  });
}

/** After a lot write: its fresh detail, the lists and its history. */
function useLotMutation<V, R = LotDetail>(
  workspaceId: string,
  run: (variables: V) => Promise<R>,
  lotOf: (result: R) => LotDetail = (result) => result as LotDetail,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      const lot = lotOf(result);
      queryClient.setQueryData(inspectionKeys.lot(workspaceId, lot.id), lot);
      void queryClient.invalidateQueries({
        queryKey: appRecordKeys.record("inspection_lot", lot.id),
      });
      // A goods-in decision changes the receipt and stock too.
      if (lot.document) {
        void queryClient.invalidateQueries({ queryKey: ["inventory"] });
      }
      if (lot.workOrder) {
        void queryClient.invalidateQueries({ queryKey: ["production"] });
      }
      return queryClient.invalidateQueries({
        queryKey: qualityKeys.all(workspaceId),
        predicate: (query) =>
          !(
            query.queryKey[2] === "inspection-lot" &&
            query.queryKey[3] === lot.id
          ),
      });
    },
  });
}

export function useCreateInspectionLot(workspaceId: string) {
  return useLotMutation(workspaceId, (body: CreateLotInput) =>
    createInspectionLot(workspaceId, body),
  );
}

export function useRecordReadings(workspaceId: string, lotId: string) {
  return useLotMutation(workspaceId, (body: RecordReadingsInput) =>
    recordReadings(lotId, body),
  );
}

export function useLabelSample(workspaceId: string, lotId: string) {
  return useLotMutation(
    workspaceId,
    (body: SampleLabelInput) => labelSample(lotId, body),
    (result) => result.lot,
  );
}

export function useDecideLot(workspaceId: string, lotId: string) {
  return useLotMutation(workspaceId, (body: DecideLotInput) =>
    decideLot(lotId, body),
  );
}

export function useReviewLot(workspaceId: string, lotId: string) {
  return useLotMutation(workspaceId, (body: ReviewLotInput) =>
    reviewLot(lotId, body),
  );
}

export function useCancelLot(workspaceId: string, lotId: string) {
  return useLotMutation(workspaceId, (reason: string) =>
    cancelLot(lotId, reason),
  );
}

export function useOpenLotIssue(workspaceId: string, lotId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (projectId?: string) => openLotIssue(lotId, projectId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: qualityKeys.all(workspaceId) }),
  });
}
