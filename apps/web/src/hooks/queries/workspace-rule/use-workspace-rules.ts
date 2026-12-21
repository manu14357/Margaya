import { useQuery } from "@tanstack/react-query";
import {
  getAutomationTemplates,
  getWorkspaceRuleRuns,
  getWorkspaceRules,
} from "@/fetchers/workspace-rule/workspace-rules";

export const workspaceRuleQueryKeys = {
  all: (workspaceId: string) => ["workspace-rules", workspaceId] as const,
  rules: (workspaceId: string) =>
    ["workspace-rules", workspaceId, "list"] as const,
  runs: (workspaceId: string) =>
    ["workspace-rules", workspaceId, "runs"] as const,
  templates: (workspaceId: string) =>
    ["workspace-rules", workspaceId, "templates"] as const,
};

/** The ready-made automations and which are switched on. */
export function useAutomationTemplates(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceRuleQueryKeys.templates(workspaceId ?? ""),
    queryFn: () => getAutomationTemplates(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
  });
}

export function useWorkspaceRules(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceRuleQueryKeys.rules(workspaceId ?? ""),
    queryFn: () => getWorkspaceRules(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
  });
}

/** The latest runs; refreshed while the history is open. */
export function useWorkspaceRuleRuns(
  workspaceId: string | undefined,
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: workspaceRuleQueryKeys.runs(workspaceId ?? ""),
    queryFn: () => getWorkspaceRuleRuns(workspaceId ?? ""),
    enabled: Boolean(workspaceId) && enabled,
    refetchInterval: enabled ? 15_000 : false,
  });
}
