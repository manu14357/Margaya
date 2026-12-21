import { useMutation, useQueryClient } from "@tanstack/react-query";
import { logJobTime } from "@/fetchers/service/field";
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
import type { ServiceJobPayload } from "@/lib/offline-tasks/executors";
import { sendOrQueue } from "@/lib/offline-tasks/runtime";
import type { OutboxKind } from "@/lib/offline-tasks/store";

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

/**
 * Where a technician's changes go when the server can't be reached: the
 * outbox, replayed through the same routes with the same idempotency key.
 */
export type OfflineJob = { projectId: string; summary: string };

/** Everything people do on one job. `offline` queues a technician's work. */
export function useJobMutations(
  workspaceId: string,
  jobId: string,
  offline?: OfflineJob,
) {
  const queryClient = useQueryClient();
  const onSettled = useJobChanged(workspaceId);
  const ref = { workspaceId, jobId };
  // The answer is the job as it is now: the page shows it at once. A queued
  // change has no answer yet; the job shows it after it is sent.
  const onSuccess = (job: ServiceJob | null) => {
    if (job) queryClient.setQueryData(jobKeys.one(workspaceId, jobId), job);
  };
  const answered = { onSuccess, onSettled };
  // Offline too: a paused mutation would never reach the outbox.
  const kept = {
    ...answered,
    networkMode: offline ? ("always" as const) : ("online" as const),
  };
  const queue = async (
    kind: OutboxKind,
    change: Omit<ServiceJobPayload, "workspaceId" | "jobId">,
    direct: (idempotencyKey?: string) => Promise<ServiceJob>,
  ): Promise<ServiceJob | null> => {
    if (!offline) return direct();
    const outcome = await sendOrQueue({
      change: {
        kind,
        workspaceId,
        projectId: offline.projectId,
        summary: offline.summary,
        payload: { workspaceId, jobId, ...change },
      },
      direct,
    });
    return outcome.queued ? null : outcome.data;
  };
  return {
    update: useMutation({
      mutationFn: (input: UpdateJobInput) => updateJob(ref, input),
      ...answered,
    }),
    move: useMutation({
      mutationFn: (call: {
        action: "start" | "hold" | "resume" | "reopen";
        input: JobMoveInput;
      }) =>
        call.action === "reopen"
          ? moveJob(ref, call.action, call.input)
          : queue(
              "service.move",
              { action: call.action, input: call.input },
              (key) =>
                moveJob(ref, call.action, {
                  ...call.input,
                  ...(key && { idempotencyKey: key }),
                }),
            ),
      ...kept,
    }),
    complete: useMutation({
      mutationFn: (input: CompleteJobInput) =>
        queue("service.complete", { input }, (key) =>
          completeJob(ref, { ...input, ...(key && { idempotencyKey: key }) }),
        ),
      ...kept,
    }),
    cancel: useMutation({
      mutationFn: (input: CancelJobInput) => cancelJob(ref, input),
      ...answered,
    }),
    work: useMutation({
      mutationFn: (input: JobWorkInput) =>
        queue("service.work", { input }, () => saveJobWork(ref, input)),
      ...kept,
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
      mutationFn: (input: AddPartInput) =>
        queue("service.part", { input }, (key) =>
          addJobPart(ref, { ...input, ...(key && { idempotencyKey: key }) }),
        ),
      ...kept,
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

/**
 * Time worked on a job, written afterwards. It carries when the work ended,
 * so a change sent later from the outbox still lands on the right day.
 */
export function useLogJobTime(
  workspaceId: string,
  jobId: string,
  offline?: OfflineJob,
) {
  const onSettled = useJobChanged(workspaceId);
  return useMutation({
    networkMode: offline ? "always" : "online",
    mutationFn: async (input: { minutes: number; note: string | null }) => {
      const call = { ...input, endedAt: new Date().toISOString() };
      const ref = { workspaceId, jobId };
      if (!offline) return { queued: false, ...(await logJobTime(ref, call)) };
      const outcome = await sendOrQueue({
        change: {
          kind: "service.time",
          workspaceId,
          projectId: offline.projectId,
          summary: offline.summary,
          payload: { workspaceId, jobId, input: call },
        },
        direct: (key) => logJobTime(ref, call, key),
      });
      return outcome.queued
        ? { queued: true, seconds: null }
        : { queued: false, ...outcome.data };
    },
    onSettled,
  });
}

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
