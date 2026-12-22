import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createWorkspaceRule,
  deleteWorkspaceRule,
  restoreWorkspaceRuleVersion,
  retryWorkspaceRuleRun,
  type SwitchOnTemplateInput,
  switchOnAutomationTemplate,
  testWorkspaceRule,
  updateWorkspaceRule,
  type WorkspaceRuleInput,
  type WorkspaceRuleList,
  type WorkspaceRulePatch,
  type WorkspaceRuleTestInput,
} from "@/fetchers/workspace-rule/workspace-rules";
import { workspaceRuleQueryKeys } from "@/hooks/queries/workspace-rule/use-workspace-rules";

function useInvalidate(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: workspaceRuleQueryKeys.all(workspaceId),
    });
}

export function useCreateWorkspaceRule(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (input: WorkspaceRuleInput) =>
      createWorkspaceRule(workspaceId, input),
    onSettled: invalidate,
  });
}

/** Saves a change; a toggle moves the switch at once, and back on error. */
export function useUpdateWorkspaceRule(workspaceId: string) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate(workspaceId);
  const key = workspaceRuleQueryKeys.rules(workspaceId);
  return useMutation({
    mutationFn: ({
      ruleId,
      patch,
    }: {
      ruleId: string;
      patch: WorkspaceRulePatch;
    }) => updateWorkspaceRule(workspaceId, ruleId, patch),
    onMutate: async ({ ruleId, patch }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<WorkspaceRuleList>(key);
      if (previous && patch.enabled !== undefined) {
        queryClient.setQueryData<WorkspaceRuleList>(key, {
          rules: previous.rules.map((rule) =>
            rule.id === ruleId
              ? { ...rule, enabled: Boolean(patch.enabled) }
              : rule,
          ),
        });
      }
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: invalidate,
  });
}

export function useDeleteWorkspaceRule(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (ruleId: string) => deleteWorkspaceRule(workspaceId, ruleId),
    onSettled: invalidate,
  });
}

export function useRetryWorkspaceRuleRun(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: (runId: string) => retryWorkspaceRuleRun(workspaceId, runId),
    onSettled: invalidate,
  });
}

export function useSwitchOnAutomationTemplate(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: ({
      templateKey,
      input,
    }: {
      templateKey: string;
      input: SwitchOnTemplateInput;
    }) => switchOnAutomationTemplate(workspaceId, templateKey, input),
    onSettled: invalidate,
  });
}

/** Tries a rule on one record; a dry run, so nothing to refresh. */
export function useTestWorkspaceRule(workspaceId: string) {
  return useMutation({
    mutationFn: (input: WorkspaceRuleTestInput) =>
      testWorkspaceRule(workspaceId, input),
  });
}

/** Brings back an earlier version; the list and its versions refresh. */
export function useRestoreWorkspaceRuleVersion(workspaceId: string) {
  const invalidate = useInvalidate(workspaceId);
  return useMutation({
    mutationFn: ({
      ruleId,
      versionId,
    }: {
      ruleId: string;
      versionId: string;
    }) => restoreWorkspaceRuleVersion(workspaceId, ruleId, versionId),
    onSettled: invalidate,
  });
}
