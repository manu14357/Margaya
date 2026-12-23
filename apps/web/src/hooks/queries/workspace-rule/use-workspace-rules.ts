import { useQuery } from "@tanstack/react-query";
import {
  getAutomationTemplates,
  getWorkspaceRuleDestinations,
  getWorkspaceRuleRuns,
  getWorkspaceRules,
  getWorkspaceRuleVersions,
} from "@/fetchers/workspace-rule/workspace-rules";

export const workspaceRuleQueryKeys = {
  all: (workspaceId: string) => ["workspace-rules", workspaceId] as const,
  rules: (workspaceId: string) =>
    ["workspace-rules", workspaceId, "list"] as const,
  runs: (workspaceId: string) =>
    ["workspace-rules", workspaceId, "runs"] as const,
  templates: (workspaceId: string) =>
    ["workspace-rules", workspaceId, "templates"] as const,
  destinations: (workspaceId: string) =>
    ["workspace-rules", workspaceId, "destinations"] as const,
  versions: (workspaceId: string, ruleId: string) =>
    ["workspace-rules", workspaceId, "versions", ruleId] as const,
};

/** A rule's earlier saves; loaded while its versions are open. */
export function useWorkspaceRuleVersions(
  workspaceId: string,
  ruleId: string | null,
) {
  return useQuery({
    queryKey: workspaceRuleQueryKeys.versions(workspaceId, ruleId ?? ""),
    queryFn: () => getWorkspaceRuleVersions(workspaceId, ruleId ?? ""),
    enabled: Boolean(workspaceId && ruleId),
  });
}

/** Chats and webhooks a rule can post to (Slack, Discord, Mattermost, Telegram; webhooks). */
export function useWorkspaceRuleDestinations(workspaceId: string | undefined) {
  return useQuery({
    queryKey: workspaceRuleQueryKeys.destinations(workspaceId ?? ""),
    queryFn: () => getWorkspaceRuleDestinations(workspaceId ?? ""),
    enabled: Boolean(workspaceId),
  });
}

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
