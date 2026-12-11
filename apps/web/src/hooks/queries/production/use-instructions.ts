import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  addStep,
  answerStep,
  archiveInstruction,
  compareVersions,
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
import { appRecordKeys } from "@/hooks/queries/app-record/use-app-record";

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
      mutationFn: (input: { versionId: string; note: string | null }) =>
        publishVersion({ ...ref, versionId: input.versionId }, input.note),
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

// --- following one ----------------------------------------------------------

/** The instruction of an operation or a task, and where its run stands. */
export function useAssignedInstruction(
  workspaceId: string,
  target: RunTarget,
  enabled = true,
) {
  return useQuery({
    queryKey: instructionKeys.target(workspaceId, target),
    queryFn: () => getAssignedInstruction(workspaceId, target),
    enabled,
  });
}

export function useStartRun(workspaceId: string, target: RunTarget) {
  const queryClient = useQueryClient();
  return useMutation({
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

export function useInstructionRun(workspaceId: string, runId: string) {
  return useQuery({
    queryKey: instructionKeys.run(workspaceId, runId),
    queryFn: () => getRun({ workspaceId, runId }),
  });
}

export function useRunMutations(workspaceId: string, runId: string) {
  const queryClient = useQueryClient();
  const ref = { workspaceId, runId };
  const key = instructionKeys.run(workspaceId, runId);
  const onSuccess = (run: InstructionRun) => queryClient.setQueryData(key, run);
  // The page behind the player is read again first, so it never offers to go
  // on with a run that just ended. This run is left as it is until the player
  // has closed; everything else reads again when it is shown.
  const ended = async ({ operation, task }: InstructionRun) => {
    await queryClient.invalidateQueries({
      queryKey: instructionKeys.target(
        workspaceId,
        operation
          ? { type: "operation", id: operation.id }
          : { type: "task", id: task.id },
      ),
      refetchType: "all",
    });
    await queryClient.invalidateQueries({
      queryKey: ["production", workspaceId],
      refetchType: "none",
    });
  };
  const onError = () => queryClient.invalidateQueries({ queryKey: key });
  return {
    answer: useMutation({
      mutationFn: (input: { stepId: string; answer: StepAnswerInput }) =>
        answerStep(ref, input.stepId, input.answer),
      onSuccess,
      // Someone else may have finished or discarded it meanwhile.
      onError,
    }),
    finish: useMutation({
      mutationFn: (overrideReason: string | null) =>
        finishRun(ref, overrideReason),
      onSuccess: ended,
      onError,
    }),
    discard: useMutation({
      mutationFn: () => discardRun(ref),
      onSuccess: async () => {
        const run = queryClient.getQueryData<InstructionRun>(key);
        if (run) await ended(run);
      },
      onError,
    }),
  };
}
