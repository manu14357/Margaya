import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createSkill,
  deleteSkill,
  type GiveSkillInput,
  giveSkill,
  grantSkillPass,
  importSkills,
  type RequirementInput,
  removeRequirement,
  removeSkillPass,
  type SkillInput,
  setRequirement,
  takeSkill,
  updateSkill,
} from "@/fetchers/people/skills";
import { moduleSetupKeys } from "@/hooks/queries/module-help/use-module-setup";

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ["people", workspaceId] });
    void queryClient.invalidateQueries({
      queryKey: moduleSetupKeys.one(workspaceId, "people"),
    });
    // What keeps somebody from starting an operation.
    void queryClient.invalidateQueries({
      queryKey: ["production", workspaceId],
    });
  };
}

export function useCreateSkill(workspaceId: string) {
  return useMutation({
    mutationFn: (input: SkillInput) => createSkill(workspaceId, input),
    onSuccess: useRefresh(workspaceId),
  });
}

export function useSkillMutations(workspaceId: string, skillId: string) {
  const onSuccess = useRefresh(workspaceId);
  return {
    update: useMutation({
      mutationFn: (input: Partial<SkillInput>) =>
        updateSkill(workspaceId, skillId, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: () => deleteSkill(workspaceId, skillId),
      onSuccess,
    }),
    setRequirement: useMutation({
      mutationFn: (input: RequirementInput) =>
        setRequirement(workspaceId, skillId, input),
      onSuccess,
    }),
    removeRequirement: useMutation({
      mutationFn: (requirementId: string) =>
        removeRequirement(workspaceId, skillId, requirementId),
      onSuccess,
    }),
  };
}

/** Giving and taking away, for one skill or another. */
export function useHeldSkillMutations(workspaceId: string) {
  const onSuccess = useRefresh(workspaceId);
  return {
    give: useMutation({
      mutationFn: ({
        skillId,
        ...input
      }: GiveSkillInput & { skillId: string }) =>
        giveSkill(workspaceId, skillId, input),
      onSuccess,
    }),
    take: useMutation({
      mutationFn: (input: { skillId: string; userId: string }) =>
        takeSkill(workspaceId, input.skillId, input.userId),
      onSuccess,
    }),
  };
}

export function useImportSkills(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { csv: string; dryRun: boolean }) =>
      importSkills(workspaceId, input),
    onSuccess: (report) => {
      if (report.committed) refresh();
    },
  });
}

export function useSkillPassMutations(
  workspaceId: string,
  operationId: string,
) {
  const onSuccess = useRefresh(workspaceId);
  return {
    grant: useMutation({
      mutationFn: (input: { userId: string; reason: string }) =>
        grantSkillPass(workspaceId, operationId, input),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: (userId: string) =>
        removeSkillPass(workspaceId, operationId, userId),
      onSuccess,
    }),
  };
}
