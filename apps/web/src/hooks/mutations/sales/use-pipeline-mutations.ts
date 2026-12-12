import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  acceptPipelineRequest,
  type CreateOpportunityInput,
  createOpportunity,
  decideOpportunity,
  type FromRequestInput,
  type Opportunity,
  type OpportunityOutcomeInput,
  type Pipeline,
  setUpPipeline,
  type UpdateOpportunityInput,
  updateOpportunity,
} from "@/fetchers/sales/pipeline";
import updateTaskStatus from "@/fetchers/task/update-task-status";
import { invalidateAfterStatusChange } from "@/hooks/mutations/task/use-update-task-status";
import { customerKeys } from "@/hooks/queries/customers/use-customers";
import { intakeQueryKeys } from "@/hooks/queries/intake/intake-query-keys";
import { pipelineKeys } from "@/hooks/queries/sales/use-pipeline";
import { salesKeys } from "@/hooks/queries/sales/use-sales-setup";

/** A deal is a task: its board, page and lists follow every change. */
function useAfterDeal(workspaceId: string) {
  const queryClient = useQueryClient();
  return (deal?: { taskId: string; projectId: string }) => {
    if (deal) {
      invalidateAfterStatusChange(queryClient, {
        id: deal.taskId,
        projectId: deal.projectId,
      });
    }
    void queryClient.invalidateQueries({
      queryKey: customerKeys.all(workspaceId),
    });
    return queryClient.invalidateQueries({
      queryKey: pipelineKeys.all(workspaceId),
    });
  };
}

export function useSetUpPipeline(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => setUpPipeline(workspaceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      return queryClient.invalidateQueries({
        queryKey: salesKeys.all(workspaceId),
      });
    },
  });
}

export function useCreateOpportunity(workspaceId: string) {
  const after = useAfterDeal(workspaceId);
  return useMutation({
    mutationFn: (input: CreateOpportunityInput) =>
      createOpportunity(workspaceId, input),
    onSuccess: (deal) => after(deal),
  });
}

export function useUpdateOpportunity(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  const after = useAfterDeal(workspaceId);
  return useMutation({
    mutationFn: (input: UpdateOpportunityInput) =>
      updateOpportunity(workspaceId, taskId, input),
    onSuccess: (deal) => {
      queryClient.setQueryData(pipelineKeys.one(workspaceId, taskId), deal);
      return after();
    },
  });
}

export function useDecideOpportunity(workspaceId: string, taskId: string) {
  const queryClient = useQueryClient();
  const after = useAfterDeal(workspaceId);
  return useMutation({
    mutationFn: (input: OpportunityOutcomeInput) =>
      decideOpportunity(workspaceId, taskId, input),
    onSuccess: (deal) => {
      queryClient.setQueryData(pipelineKeys.one(workspaceId, taskId), deal);
      return after(deal);
    },
  });
}

/** Moves a deal to another stage, which is moving its task. */
export function useMoveOpportunity(workspaceId: string) {
  const queryClient = useQueryClient();
  const after = useAfterDeal(workspaceId);
  const board = [...pipelineKeys.all(workspaceId), "board"];
  return useMutation({
    mutationFn: ({ deal, stage }: { deal: Opportunity; stage: string }) =>
      updateTaskStatus(deal.taskId, { status: stage }),
    onMutate: async ({ deal, stage }) => {
      await queryClient.cancelQueries({ queryKey: board });
      const before = queryClient.getQueriesData<Pipeline>({ queryKey: board });
      // The card is in its new column at once; counts and totals follow.
      queryClient.setQueriesData<Pipeline>(
        { queryKey: board },
        (pipeline) =>
          pipeline && {
            ...pipeline,
            opportunities: pipeline.opportunities.map((one) =>
              one.taskId === deal.taskId ? { ...one, stage } : one,
            ),
          },
      );
      return { before };
    },
    onError: (_error, _move, context) => {
      for (const [key, data] of context?.before ?? []) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: (_data, _error, { deal }) => after(deal),
  });
}

export function useAcceptPipelineRequest(workspaceId: string) {
  const queryClient = useQueryClient();
  const after = useAfterDeal(workspaceId);
  return useMutation({
    mutationFn: (input: FromRequestInput) =>
      acceptPipelineRequest(workspaceId, input),
    onSuccess: () => {
      // The request left the intake inbox: every intake list reads again.
      for (const queryKey of [
        ["intake-items"],
        intakeQueryKeys.items(),
        ["intake-item-by-task"],
        ["intake-summary"],
      ]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      void queryClient.invalidateQueries({
        queryKey: salesKeys.all(workspaceId),
      });
      return after();
    },
  });
}
