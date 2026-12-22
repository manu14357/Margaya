import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import type { FloorOperation } from "@/fetchers/production/floor";
import {
  addStep,
  answerStep,
  archiveInstruction,
  compareVersions,
  copyItemModel,
  createInstruction,
  createVersion,
  deleteInstruction,
  deleteStep,
  deleteVersion,
  discardRun,
  duplicateInstruction,
  finishRun,
  getAssignedInstruction,
  getInstruction,
  getInstructionUse,
  getRun,
  getVersion,
  type InstructionInput,
  type InstructionListQuery,
  type InstructionRef,
  type InstructionRun,
  type InstructionStepInput,
  type InstructionVersion,
  linkTaskInstruction,
  listInstructionRuns,
  listInstructions,
  orderSteps,
  publishVersion,
  type RunTarget,
  restoreInstruction,
  type StepAnswerInput,
  startRun,
  unlinkTaskInstruction,
  updateInstruction,
  updateStep,
  type VersionRef,
} from "@/fetchers/production/instructions";
import { uploadRecordFile } from "@/fetchers/record-file/record-files";
import type { SignatureInput } from "@/fetchers/signature/signature";
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";
import { floorKeys } from "@/hooks/queries/production/use-floor";
import { recordKeys } from "@/hooks/queries/record-file/record-keys";
import {
  rememberPhoto,
  withWaiting,
  withWaitingFinish,
} from "@/lib/instruction-runs";
import { localRef } from "@/lib/offline-tasks/outbox";
import {
  discardChange,
  getOfflineTasksState,
  sendOrQueue,
  useOfflineTasks,
} from "@/lib/offline-tasks/runtime";
import { serverNow } from "@/lib/production-floor";

// Every key starts with ["production", workspaceId], the prefix a production
// hint refreshes.
export const instructionKeys = {
  all: (workspaceId: string) =>
    ["production", workspaceId, "instructions"] as const,
  one: (workspaceId: string, instructionId: string) =>
    [...instructionKeys.all(workspaceId), instructionId] as const,
  version: (workspaceId: string, instructionId: string, versionId: string) =>
    [
      ...instructionKeys.one(workspaceId, instructionId),
      "version",
      versionId,
    ] as const,
  target: (workspaceId: string, target: RunTarget) =>
    [
      "production",
      workspaceId,
      "assigned-instruction",
      target.type,
      target.id,
    ] as const,
  run: (workspaceId: string, runId: string) =>
    ["production", workspaceId, "instruction-run", runId] as const,
};

export function useInstructions(
  workspaceId: string,
  query: InstructionListQuery,
  options: { enabled?: boolean } = {},
) {
  return useInfiniteQuery({
    queryKey: [...instructionKeys.all(workspaceId), "list", query],
    queryFn: ({ pageParam }) =>
      listInstructions(workspaceId, query, pageParam || undefined),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: options.enabled ?? true,
  });
}

export function useInstruction(
  workspaceId: string,
  instructionId: string | null,
) {
  return useQuery({
    queryKey: instructionKeys.one(workspaceId, instructionId ?? ""),
    queryFn: () =>
      getInstruction({ workspaceId, instructionId: instructionId ?? "" }),
    enabled: Boolean(instructionId),
  });
}

export function useInstructionVersion(
  workspaceId: string,
  instructionId: string,
  versionId: string | null,
) {
  return useQuery({
    queryKey: instructionKeys.version(
      workspaceId,
      instructionId,
      versionId ?? "",
    ),
    queryFn: () =>
      getVersion({ workspaceId, instructionId, versionId: versionId ?? "" }),
    enabled: Boolean(versionId),
  });
}

export function useInstructionComparison(
  ref: InstructionRef,
  query: { from: string; to: string } | null,
) {
  return useQuery({
    queryKey: [
      ...instructionKeys.one(ref.workspaceId, ref.instructionId),
      "compare",
      query?.from,
      query?.to,
    ],
    queryFn: () => compareVersions(ref, query ?? { from: "", to: "" }),
    enabled: query !== null,
  });
}

export function useInstructionUse(ref: InstructionRef) {
  return useQuery({
    queryKey: [
      ...instructionKeys.one(ref.workspaceId, ref.instructionId),
      "use",
    ],
    queryFn: () => getInstructionUse(ref),
  });
}

export function useInstructionRuns(ref: InstructionRef) {
  return useQuery({
    queryKey: [
      ...instructionKeys.one(ref.workspaceId, ref.instructionId),
      "runs",
    ],
    queryFn: () => listInstructionRuns(ref),
  });
}

function refresh(queryClient: QueryClient, ref: InstructionRef) {
  void queryClient.invalidateQueries({
    queryKey: ["production", ref.workspaceId],
  });
  void queryClient.invalidateQueries({
    queryKey: appRecordKeys.history("work_instruction", ref.instructionId),
  });
}

export function useCreateInstruction(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: InstructionInput) =>
      createInstruction(workspaceId, input),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: instructionKeys.all(workspaceId),
      }),
  });
}

/** The instruction itself and its versions. */
export function useInstructionMutations(ref: InstructionRef) {
  const queryClient = useQueryClient();
  // Also after a refusal: someone else may have moved it on.
  const onSettled = () => refresh(queryClient, ref);
  return {
    update: useMutation({
      mutationFn: (input: Partial<InstructionInput>) =>
        updateInstruction(ref, input),
      onSettled,
    }),
    remove: useMutation({
      mutationFn: () => deleteInstruction(ref),
      onSuccess: () => {
        queryClient.removeQueries({
          queryKey: instructionKeys.one(ref.workspaceId, ref.instructionId),
        });
        void queryClient.invalidateQueries({
          queryKey: instructionKeys.all(ref.workspaceId),
        });
      },
    }),
    archive: useMutation({
      mutationFn: () => archiveInstruction(ref),
      onSettled,
    }),
    restore: useMutation({
      mutationFn: () => restoreInstruction(ref),
      onSettled,
    }),
    duplicate: useMutation({
      mutationFn: () => duplicateInstruction(ref),
      onSettled,
    }),
    newVersion: useMutation({
      mutationFn: (fromVersionId: string | undefined) =>
        createVersion(ref, fromVersionId),
      onSettled,
    }),
    publish: useMutation({
      mutationFn: (input: {
        versionId: string;
        note: string | null;
        signature?: SignatureInput;
      }) =>
        publishVersion(
          { ...ref, versionId: input.versionId },
          input.note,
          input.signature,
        ),
      onSettled,
    }),
    discardDraft: useMutation({
      mutationFn: (versionId: string) => deleteVersion({ ...ref, versionId }),
      onSettled,
    }),
  };
}

/** The steps of a draft; every write answers the whole draft. */
export function useStepMutations(ref: VersionRef) {
  const queryClient = useQueryClient();
  const key = instructionKeys.version(
    ref.workspaceId,
    ref.instructionId,
    ref.versionId,
  );
  const onSuccess = (version: InstructionVersion) =>
    queryClient.setQueryData(key, version);
  const onSettled = () => refresh(queryClient, ref);
  return {
    add: useMutation({
      mutationFn: (input: InstructionStepInput) => addStep(ref, input),
      onSuccess,
      onSettled,
    }),
    update: useMutation({
      mutationFn: (input: {
        stepId: string;
        patch: Partial<InstructionStepInput>;
      }) => updateStep(ref, input.stepId, input.patch),
      onSuccess,
      onSettled,
    }),
    remove: useMutation({
      mutationFn: (stepId: string) => deleteStep(ref, stepId),
      onSuccess,
      onSettled,
    }),
    reorder: useMutation({
      mutationFn: (stepIds: string[]) => orderSteps(ref, stepIds),
      onSuccess,
      onSettled,
    }),
  };
}

/** Brings a 3D file of the item into the instruction, for its steps' views. */
export function useCopyItemModel(ref: InstructionRef) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) => copyItemModel(ref, fileId),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: recordKeys.files("work_instruction", ref.instructionId),
      }),
  });
}

// --- following one ----------------------------------------------------------

/** The instruction of an operation or a task, and where its run stands. */
export function useAssignedInstruction(
  workspaceId: string,
  target: RunTarget,
  enabled = true,
) {
  const { items } = useOfflineTasks();
  const { user } = useAuth();
  const query = useQuery({
    queryKey: instructionKeys.target(workspaceId, target),
    queryFn: () => getAssignedInstruction(workspaceId, target),
    enabled,
  });
  return {
    ...query,
    data: query.data && withWaitingFinish(query.data, items, user),
  };
}

export function useStartRun(workspaceId: string, target: RunTarget) {
  const queryClient = useQueryClient();
  return useMutation({
    // Starting needs the server: without a connection it says so at once.
    networkMode: "always",
    mutationFn: (lotId?: string | null) => startRun(workspaceId, target, lotId),
    onSuccess: (run) =>
      queryClient.setQueryData(instructionKeys.run(workspaceId, run.id), run),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: instructionKeys.target(workspaceId, target),
      }),
  });
}

export function useTaskInstructionMutations(
  workspaceId: string,
  taskId: string,
) {
  const queryClient = useQueryClient();
  const onSettled = () =>
    queryClient.invalidateQueries({ queryKey: ["production", workspaceId] });
  return {
    link: useMutation({
      mutationFn: (input: { instructionId: string; required: boolean }) =>
        linkTaskInstruction(workspaceId, taskId, input),
      onSettled,
    }),
    unlink: useMutation({
      mutationFn: () => unlinkTaskInstruction(workspaceId, taskId),
      onSettled,
    }),
  };
}

/** A run as it stands, with the answers this device still has to send. */
export function useInstructionRun(workspaceId: string, runId: string) {
  const { items } = useOfflineTasks();
  const { user } = useAuth();
  const query = useQuery({
    queryKey: instructionKeys.run(workspaceId, runId),
    queryFn: () => getRun({ workspaceId, runId }),
  });
  return { ...query, data: query.data && withWaiting(query.data, items, user) };
}

/** Of an operation's checks: what a finished instruction settles. */
const INSTRUCTION_PROBLEMS = [
  "instruction_not_started",
  "instruction_not_finished",
];

/**
 * Answering, finishing and discarding a run. Answers, photos and the finish
 * are kept on the device when the server can't be reached and are sent
 * later, in order; a refused one "needs attention" in the outbox.
 */
export function useRunMutations(workspaceId: string, run: InstructionRun) {
  const queryClient = useQueryClient();
  const runId = run.id;
  const ref = { workspaceId, runId };
  const key = instructionKeys.run(workspaceId, runId);
  const payload = {
    ...ref,
    // Finishing the operation goes after what its instruction still sends.
    ...(run.operation && { operationId: run.operation.id }),
  };
  const change = (what: string) => ({
    workspaceId,
    projectId: run.task.projectId,
    summary: `${run.instruction.name}: ${what}`,
  });
  // The page behind the player is read again first, so it never offers to go
  // on with a run that just ended. This run is left as it is until the player
  // has closed; everything else reads again when it is shown.
  const ended = async () => {
    await queryClient.invalidateQueries({
      queryKey: instructionKeys.target(
        workspaceId,
        run.operation
          ? { type: "operation", id: run.operation.id }
          : { type: "task", id: run.task.id },
      ),
      refetchType: "all",
    });
    await queryClient.invalidateQueries({
      queryKey: ["production", workspaceId],
      refetchType: "none",
    });
  };
  const onError = () => queryClient.invalidateQueries({ queryKey: key });
  // Without a connection the change has to be kept, not paused.
  const networkMode = "always" as const;
  return {
    answer: useMutation({
      networkMode,
      mutationFn: async (input: {
        stepId: string;
        title: string;
        answer: StepAnswerInput;
      }) => {
        const answer = { ...input.answer, occurredAt: serverNow() };
        const sent = await sendOrQueue({
          change: {
            ...change(input.title),
            kind: "instruction.answer",
            payload: { ...payload, stepId: input.stepId, answer },
          },
          direct: (idempotencyKey) =>
            answerStep(ref, input.stepId, { ...answer, idempotencyKey }),
        });
        if (!sent.queued) queryClient.setQueryData(key, sent.data);
      },
      // Someone else may have finished or discarded it meanwhile.
      onError,
    }),
    /** Stores the photo and answers with the id to put in the answer. */
    photo: useMutation({
      networkMode,
      mutationFn: async (file: File) => {
        const fileName = file.name || "photo.jpg";
        const sent = await sendOrQueue({
          change: {
            ...change(fileName),
            kind: "instruction.photo",
            payload: {
              ...payload,
              fileName,
              contentType: file.type || "application/octet-stream",
              size: file.size,
            },
          },
          direct: () =>
            uploadRecordFile(
              {
                workspaceId,
                recordType: "work_instruction_run",
                recordId: runId,
              },
              file,
              { name: fileName },
            ),
          blob: file,
        });
        if (!sent.queued) return sent.data.id;
        const id = localRef(sent.item.id);
        rememberPhoto(id, file);
        return id;
      },
    }),
    finish: useMutation({
      networkMode,
      mutationFn: async (overrideReason: string | null) => {
        const input = { overrideReason, occurredAt: serverNow() };
        const { queued } = await sendOrQueue({
          change: {
            ...change(run.instruction.number),
            kind: "instruction.finish",
            payload: { ...payload, ...input },
          },
          direct: () => finishRun(ref, input),
        });
        if (!queued) return ended();
        // The operation can be finished next, still without a connection.
        if (run.operation) {
          queryClient.setQueryData<FloorOperation>(
            floorKeys.operation(workspaceId, run.operation.id),
            (shown) =>
              shown && {
                ...shown,
                finishProblems: shown.finishProblems.filter(
                  ({ code }) => !INSTRUCTION_PROBLEMS.includes(code),
                ),
              },
          );
        }
      },
      onError,
    }),
    discard: useMutation({
      networkMode,
      mutationFn: () => discardRun(ref),
      onSuccess: async () => {
        for (const item of getOfflineTasksState().items) {
          if (item.payload.runId === runId && item.state !== "synced") {
            await discardChange(item.id);
          }
        }
        await ended();
      },
      onError,
    }),
  };
}
