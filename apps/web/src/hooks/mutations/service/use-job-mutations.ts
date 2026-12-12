import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AddPartInput,
  type AnswerEstimateInput,
  addJobPart,
  answerEstimate,
  type CancelJobInput,
  type CompleteJobInput,
  type CreateJobInput,
  cancelJob,
  completeJob,
  createJob,
  deleteJob,
  deleteVisit,
  type EstimateInput,
  type InvoiceJobInput,
  invoiceJob,
  type JobMoveInput,
  type JobWorkInput,
  moveJob,
  moveJobTimer,
  type PlanVisitInput,
  planVisit,
  type ReturnPartInput,
  returnJobPart,
  reviseEstimate,
  type SendEstimateInput,
  type ServiceJob,
  type ServiceSettingsPatch,
  saveEstimate,
  saveJobWork,
  saveServiceSettings,
  sendEstimate,
  type UpdateJobInput,
  type UpdatePartInput,
  type UpdateVisitInput,
  updateJob,
  updateJobPart,
  updateVisit,
} from "@/fetchers/service/jobs";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { jobKeys } from "@/hooks/queries/service/use-jobs";
import { RUNNING_TIME_ENTRY_KEY } from "@/hooks/queries/time-entry/use-get-running-time-entry";

/**
 * A job moves its task, its parts write stock and its invoice is a sales
 * record: refresh all of them. Also after a refusal, because someone else may
 * have moved the job on.
 */
function useJobChanged(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    for (const queryKey of [
      ["service", workspaceId],
      ["sales", workspaceId],
      ["inventory", workspaceId],
      ["lots", workspaceId],
      ["tasks"],
      ["task"],
      ["time-entries"],
      [RUNNING_TIME_ENTRY_KEY],
      appRecordKeys.all,
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
  };
}

export function useCreateJob(workspaceId: string) {
  return useMutation({
    mutationFn: (input: CreateJobInput) => createJob(workspaceId, input),
    onSettled: useJobChanged(workspaceId),
  });
}

/** Everything people do on one job. */
export function useJobMutations(workspaceId: string, jobId: string) {
  const queryClient = useQueryClient();
  const onSettled = useJobChanged(workspaceId);
  const ref = { workspaceId, jobId };
  // The answer is the job as it is now: the page shows it at once.
  const onSuccess = (job: ServiceJob) => {
    queryClient.setQueryData(jobKeys.one(workspaceId, jobId), job);
  };
  const answered = { onSuccess, onSettled };
  return {
    update: useMutation({
      mutationFn: (input: UpdateJobInput) => updateJob(ref, input),
      ...answered,
    }),
    move: useMutation({
      mutationFn: (call: {
        action: "start" | "hold" | "resume" | "reopen";
        input: JobMoveInput;
      }) => moveJob(ref, call.action, call.input),
      ...answered,
    }),
    complete: useMutation({
      mutationFn: (input: CompleteJobInput) => completeJob(ref, input),
      ...answered,
    }),
    cancel: useMutation({
      mutationFn: (input: CancelJobInput) => cancelJob(ref, input),
      ...answered,
    }),
    work: useMutation({
      mutationFn: (input: JobWorkInput) => saveJobWork(ref, input),
      ...answered,
    }),
    remove: useMutation({
      mutationFn: (task: "keep" | "trash") => deleteJob(ref, task),
    }),
    saveEstimate: useMutation({
      mutationFn: (input: EstimateInput) => saveEstimate(ref, input),
      ...answered,
    }),
    sendEstimate: useMutation({
      mutationFn: (input: SendEstimateInput) => sendEstimate(ref, input),
      onSettled,
    }),
    answerEstimate: useMutation({
      mutationFn: (input: AnswerEstimateInput) => answerEstimate(ref, input),
      ...answered,
    }),
    reviseEstimate: useMutation({
      mutationFn: () => reviseEstimate(ref),
      ...answered,
    }),
    addPart: useMutation({
      mutationFn: (input: AddPartInput) => addJobPart(ref, input),
      ...answered,
    }),
    updatePart: useMutation({
      mutationFn: (call: { lineId: string; input: UpdatePartInput }) =>
        updateJobPart({ ...ref, lineId: call.lineId }, call.input),
      ...answered,
    }),
    returnPart: useMutation({
      mutationFn: (call: { lineId: string; input: ReturnPartInput }) =>
        returnJobPart({ ...ref, lineId: call.lineId }, call.input),
      ...answered,
    }),
    timer: useMutation({
      mutationFn: (action: "start" | "stop") => moveJobTimer(ref, action),
      ...answered,
    }),
    invoice: useMutation({
      mutationFn: (input: InvoiceJobInput) => invoiceJob(ref, input),
      onSettled,
    }),
  };
}
export type JobMutations = ReturnType<typeof useJobMutations>;

export function useVisitMutations(workspaceId: string) {
  const onSettled = useJobChanged(workspaceId);
  return {
    plan: useMutation({
      mutationFn: (input: PlanVisitInput) => planVisit(workspaceId, input),
      onSettled,
    }),
    update: useMutation({
      mutationFn: (call: { visitId: string; input: UpdateVisitInput }) =>
        updateVisit({ workspaceId, visitId: call.visitId }, call.input),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (visitId: string) => deleteVisit({ workspaceId, visitId }),
      onSettled,
    }),
  };
}

export function useSaveServiceSettings(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ServiceSettingsPatch) =>
      saveServiceSettings(workspaceId, input),
    onSuccess: (settings) => {
      queryClient.setQueryData(jobKeys.settings(workspaceId), settings);
    },
  });
}
