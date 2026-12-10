import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type ChangeRequestListQuery,
  checkRelease,
  getChangeRequest,
  getChangeRequestDiff,
  getChangeRequestImpact,
  getTaskChangeRequest,
  listCategories,
  listChangeRequests,
} from "@/fetchers/change-request/change-request";

// Every change request query of a workspace starts with
// ["change-requests", workspaceId], so the CHANGE_REQUESTS_CHANGED hint and
// the mutations refresh them with one prefix.
export const changeRequestKeys = {
  all: (workspaceId: string) => ["change-requests", workspaceId] as const,
  list: (workspaceId: string, query: ChangeRequestListQuery) =>
    ["change-requests", workspaceId, "list", query] as const,
  one: (workspaceId: string, id: string) =>
    ["change-requests", workspaceId, "one", id] as const,
  task: (workspaceId: string, taskId: string) =>
    ["change-requests", workspaceId, "task", taskId] as const,
  diff: (workspaceId: string, id: string) =>
    ["change-requests", workspaceId, "diff", id] as const,
  impact: (workspaceId: string, id: string) =>
    ["change-requests", workspaceId, "impact", id] as const,
  check: (workspaceId: string, id: string) =>
    ["change-requests", workspaceId, "check", id] as const,
  categories: (workspaceId: string) =>
    ["change-requests", workspaceId, "categories"] as const,
};

export function useChangeRequests(
  workspaceId: string,
  query: ChangeRequestListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: changeRequestKeys.list(workspaceId, query),
    queryFn: () => listChangeRequests(workspaceId, query),
    enabled: enabled && Boolean(workspaceId),
    placeholderData: keepPreviousData,
  });
}

export function useChangeRequest(
  workspaceId: string,
  id: string | null | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: changeRequestKeys.one(workspaceId, id ?? ""),
    queryFn: () => getChangeRequest(id as string),
    enabled: enabled && Boolean(workspaceId && id),
  });
}

export function useTaskChangeRequest(
  workspaceId: string,
  taskId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: changeRequestKeys.task(workspaceId, taskId),
    queryFn: () => getTaskChangeRequest(taskId),
    enabled: enabled && Boolean(workspaceId && taskId),
  });
}

export function useChangeRequestDiff(
  workspaceId: string,
  id: string,
  enabled = true,
) {
  return useQuery({
    queryKey: changeRequestKeys.diff(workspaceId, id),
    queryFn: () => getChangeRequestDiff(id),
    enabled: enabled && Boolean(workspaceId && id),
  });
}

export function useChangeRequestImpact(
  workspaceId: string,
  id: string,
  enabled = true,
) {
  return useQuery({
    queryKey: changeRequestKeys.impact(workspaceId, id),
    queryFn: () => getChangeRequestImpact(id),
    enabled: enabled && Boolean(workspaceId && id),
  });
}

export function useReleaseCheck(
  workspaceId: string,
  id: string,
  enabled = true,
) {
  return useQuery({
    queryKey: changeRequestKeys.check(workspaceId, id),
    queryFn: () => checkRelease(id),
    enabled: enabled && Boolean(workspaceId && id),
  });
}

export function useChangeRequestCategories(
  workspaceId: string,
  enabled = true,
) {
  return useQuery({
    queryKey: changeRequestKeys.categories(workspaceId),
    queryFn: () => listCategories(workspaceId),
    enabled: enabled && Boolean(workspaceId),
  });
}
