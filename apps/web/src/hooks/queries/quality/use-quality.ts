import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type ActionListQuery,
  type GaugeListQuery,
  getGauge,
  getIssue,
  getIssueForTask,
  getQualityDashboard,
  getQualitySettings,
  type IssueListQuery,
  listActions,
  listGauges,
  listIssues,
  listIssueTemplates,
  listIssueTypes,
} from "@/fetchers/quality/quality";

// Every Quality query of a workspace starts with ["quality", workspaceId],
// so the QUALITY_CHANGED hint and mutations refresh them with one prefix.
export const qualityKeys = {
  all: (workspaceId: string) => ["quality", workspaceId] as const,
  settings: (workspaceId: string) =>
    ["quality", workspaceId, "settings"] as const,
  types: (workspaceId: string, includeArchived: boolean) =>
    ["quality", workspaceId, "types", includeArchived] as const,
  templates: (workspaceId: string) =>
    ["quality", workspaceId, "templates"] as const,
  issues: (workspaceId: string, query: IssueListQuery) =>
    ["quality", workspaceId, "issues", query] as const,
  issue: (workspaceId: string, issueId: string) =>
    ["quality", workspaceId, "issue", issueId] as const,
  taskIssue: (workspaceId: string, taskId: string) =>
    ["quality", workspaceId, "task-issue", taskId] as const,
  actions: (workspaceId: string, query: ActionListQuery) =>
    ["quality", workspaceId, "actions", query] as const,
  dashboard: (workspaceId: string) =>
    ["quality", workspaceId, "dashboard"] as const,
  gauges: (workspaceId: string, query: GaugeListQuery) =>
    ["quality", workspaceId, "gauges", query] as const,
  gauge: (workspaceId: string, registerItemId: string) =>
    ["quality", workspaceId, "gauge", registerItemId] as const,
};

export function useQualitySettings(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: qualityKeys.settings(workspaceId),
    queryFn: () => getQualitySettings(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useIssueTypes(
  workspaceId: string,
  includeArchived = false,
  enabled = true,
) {
  return useQuery({
    queryKey: qualityKeys.types(workspaceId, includeArchived),
    queryFn: () => listIssueTypes(workspaceId, includeArchived),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useIssueTemplates(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: qualityKeys.templates(workspaceId),
    queryFn: () => listIssueTemplates(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useIssues(
  workspaceId: string,
  query: IssueListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: qualityKeys.issues(workspaceId, query),
    queryFn: () => listIssues(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useIssue(workspaceId: string, issueId: string) {
  return useQuery({
    queryKey: qualityKeys.issue(workspaceId, issueId),
    queryFn: () => getIssue(issueId),
    enabled: Boolean(workspaceId && issueId),
  });
}

export function useTaskIssue(
  workspaceId: string,
  taskId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: qualityKeys.taskIssue(workspaceId, taskId),
    queryFn: () => getIssueForTask(taskId),
    enabled: enabled && Boolean(workspaceId && taskId),
  });
}

export function useQualityActions(
  workspaceId: string,
  query: ActionListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: qualityKeys.actions(workspaceId, query),
    queryFn: () => listActions(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useQualityDashboard(workspaceId: string, enabled = true) {
  return useQuery({
    queryKey: qualityKeys.dashboard(workspaceId),
    queryFn: () => getQualityDashboard(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}

export function useGauges(
  workspaceId: string,
  query: GaugeListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: qualityKeys.gauges(workspaceId, query),
    queryFn: () => listGauges(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useGauge(workspaceId: string, registerItemId: string) {
  return useQuery({
    queryKey: qualityKeys.gauge(workspaceId, registerItemId),
    queryFn: () => getGauge(registerItemId),
    enabled: Boolean(workspaceId && registerItemId),
    // A non-gauge asset answers 404: the page offers to make it one.
    retry: false,
  });
}
