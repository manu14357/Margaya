import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type AmendInput,
  type AnswerInput,
  amendInspection,
  answerInspectionItem,
  type CreateChecklistInput,
  completeInspection,
  createChecklist,
  createInspection,
  createInspectionFollowUp,
  deleteChecklist,
  deleteInspection,
  type InspectionRun,
  startInspection,
  type UpdateChecklistInput,
  updateChecklist,
} from "@/fetchers/inspection/inspection";
import { inspectionKeys } from "@/hooks/queries/inspection/inspection-query-keys";
import { sendOrQueue } from "@/lib/offline-tasks/runtime";

/** A run returned for a change queued offline: the cached copy, patched. */
export type QueuedRun = InspectionRun & { queuedOffline?: true };

export function isQueuedRun(run: InspectionRun | undefined | null) {
  return Boolean(run && (run as QueuedRun).queuedOffline);
}

/** Where a run's queued changes belong, from its cached copy. */
function runContext(run: InspectionRun | undefined) {
  return { taskId: run?.taskId ?? null, projectId: run?.projectId ?? null };
}

function itemLabel(run: InspectionRun | undefined, itemId: string) {
  for (const section of run?.sections ?? []) {
    const item = section.items.find((entry) => entry.id === itemId);
    if (item) return item.label;
  }
  return itemId;
}

// Mutations for inspections. Only follow-ups create tasks (they opt in to
// the global task refresh); the rest leave task lists alone. The socket
// only updates other tabs; this tab refreshes itself here.

const meta = { refreshTaskQueries: false };

function useRefresh() {
  const queryClient = useQueryClient();
  return (run?: InspectionRun) => {
    if (run) queryClient.setQueryData(inspectionKeys.run(run.id), run);
    queryClient.invalidateQueries({ queryKey: inspectionKeys.all });
    if (run) {
      queryClient.invalidateQueries({ queryKey: ["activities", run.taskId] });
    }
  };
}

export function useCreateChecklist(projectId: string) {
  const refresh = useRefresh();
  return useMutation({
    meta,
    mutationFn: (input: CreateChecklistInput) =>
      createChecklist(projectId, input),
    onSuccess: () => refresh(),
  });
}

export function useUpdateChecklist() {
  const refresh = useRefresh();
  return useMutation({
    meta,
    mutationFn: ({ id, ...input }: UpdateChecklistInput & { id: string }) =>
      updateChecklist(id, input),
    onSuccess: () => refresh(),
  });
}

export function useDeleteChecklist() {
  const refresh = useRefresh();
  return useMutation({
    meta,
    mutationFn: (id: string) => deleteChecklist(id),
    onSuccess: () => refresh(),
  });
}

export function useCreateInspection(taskId: string) {
  const refresh = useRefresh();
  return useMutation({
    meta,
    mutationFn: (input: {
      checklistId: string;
      start?: boolean;
      location?: string | null;
      assetId?: string | null;
      operationId?: string;
    }) => createInspection(taskId, input),
    onSuccess: (run) => refresh(run),
  });
}

export function useStartInspection(runId: string) {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  return useMutation({
    meta,
    // Runs offline too: the start is queued.
    networkMode: "always",
    mutationFn: async (
      input: { location?: string | null; assetId?: string | null } = {},
    ): Promise<InspectionRun> => {
      const cached = queryClient.getQueryData<InspectionRun>(
        inspectionKeys.run(runId),
      );
      const outcome = await sendOrQueue({
        change: {
          kind: "inspection.start",
          ...runContext(cached),
          summary: cached?.checklistName ?? "",
          payload: { runId, ...input },
        },
        direct: () => startInspection(runId, input),
      });
      if (!outcome.queued) return outcome.data;
      if (!cached) throw new Error("The inspection is not on this device");
      return {
        ...cached,
        status: "in_progress",
        canAnswer: true,
        queuedOffline: true,
      } as QueuedRun;
    },
    onSuccess: (run) => refresh(run),
  });
}

type AnswerVariables = { itemId: string } & AnswerInput;

/**
 * One tap, one request. The tapped value shows at once (optimistic) and the
 * server's answer, with the item's pass/fail state, replaces it.
 */
export function useAnswerInspectionItem(runId: string) {
  const queryClient = useQueryClient();
  const key = inspectionKeys.run(runId);
  return useMutation({
    meta,
    // Runs offline too: the answer is queued.
    networkMode: "always",
    mutationFn: async ({ itemId, ...input }: AnswerVariables) => {
      const cached = queryClient.getQueryData<InspectionRun>(key);
      const outcome = await sendOrQueue({
        change: {
          kind: "inspection.answer",
          ...runContext(cached),
          summary: itemLabel(cached, itemId),
          payload: { runId, itemId, answer: input },
        },
        direct: () => answerInspectionItem(runId, itemId, input),
      });
      if (!outcome.queued) return outcome.data;
      // The optimistic answer (onMutate) is what this device shows.
      const shown = queryClient.getQueryData<InspectionRun>(key);
      if (!shown) throw new Error("The inspection is not on this device");
      return { ...shown, queuedOffline: true } as QueuedRun;
    },
    onMutate: async ({ itemId, ...input }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<InspectionRun>(key);
      if (previous) {
        const existing = previous.answers.find(
          (answer) => answer.itemId === itemId,
        );
        const patched = {
          itemId,
          result: null,
          numberValue: null,
          textValue: null,
          photoIds: [],
          comment: null,
          state: "unanswered" as const,
          photos: [],
          followUpTask: null,
          followUpHidden: false,
          answeredBy: null,
          updatedAt: new Date().toISOString(),
          ...existing,
          ...Object.fromEntries(
            Object.entries(input).filter(([, value]) => value !== undefined),
          ),
        };
        if (input.result === "pass" || input.result === "fail") {
          patched.state = input.result;
        } else if (input.result === "na") {
          patched.state = "na";
        }
        queryClient.setQueryData<InspectionRun>(key, {
          ...previous,
          answers: [
            ...previous.answers.filter((answer) => answer.itemId !== itemId),
            patched as InspectionRun["answers"][number],
          ],
        });
      }
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSuccess: (run) => {
      queryClient.setQueryData(key, run);
    },
  });
}

export function useCompleteInspection(runId: string) {
  const refresh = useRefresh();
  const queryClient = useQueryClient();
  return useMutation({
    // Automatic follow-ups may have created tasks.
    meta: { refreshTaskQueries: true },
    // Runs offline too: the sign-off is queued; the server checks the
    // answers when it arrives.
    networkMode: "always",
    mutationFn: async (statement: string): Promise<InspectionRun> => {
      const cached = queryClient.getQueryData<InspectionRun>(
        inspectionKeys.run(runId),
      );
      const outcome = await sendOrQueue({
        change: {
          kind: "inspection.complete",
          ...runContext(cached),
          summary: cached?.checklistName ?? statement,
          payload: { runId, statement },
        },
        direct: () => completeInspection(runId, statement),
      });
      if (!outcome.queued) return outcome.data;
      if (!cached) throw new Error("The inspection is not on this device");
      return { ...cached, queuedOffline: true } as QueuedRun;
    },
    onSuccess: (run) => refresh(run),
  });
}

export function useAmendInspection(runId: string) {
  const refresh = useRefresh();
  return useMutation({
    meta,
    mutationFn: (input: AmendInput) => amendInspection(runId, input),
    onSuccess: (run) => refresh(run),
  });
}

export function useDeleteInspection() {
  const refresh = useRefresh();
  return useMutation({
    meta,
    mutationFn: (runId: string) => deleteInspection(runId),
    onSuccess: () => refresh(),
  });
}

export function useCreateInspectionFollowUp(runId: string) {
  const refresh = useRefresh();
  return useMutation({
    meta: { refreshTaskQueries: true },
    mutationFn: ({
      itemId,
      projectId,
    }: {
      itemId: string;
      projectId?: string;
    }) => createInspectionFollowUp(runId, itemId, projectId),
    onSuccess: () => refresh(),
  });
}
