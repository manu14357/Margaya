import { useQuery } from "@tanstack/react-query";
import {
  getApprovalCandidates,
  getApprovalSettings,
  getMyApprovals,
  getProjectApprovalSummary,
  getTaskApprovals,
} from "@/fetchers/task-approval";
import { taskApprovalKeys } from "./task-approval-query-keys";

/** A task's approval records, lock state and what the viewer may do. */
export function useTaskApprovals(taskId: string | undefined) {
  return useQuery({
    queryKey: taskApprovalKeys.task(taskId ?? ""),
    queryFn: () => getTaskApprovals(taskId ?? ""),
    enabled: Boolean(taskId),
    staleTime: 30_000,
  });
}

/**
 * The approval state of the project's tasks that have one, keyed by task id,
 * for card badges. One small request per project, shared by every card.
 */
export function useProjectApprovalSummary(projectId: string | undefined) {
  return useQuery({
    queryKey: taskApprovalKeys.summary(projectId ?? ""),
    queryFn: () => getProjectApprovalSummary(projectId ?? ""),
    enabled: Boolean(projectId),
    staleTime: 30_000,
    select: (rows) => new Map(rows.map((row) => [row.taskId, row])),
  });
}

/**
 * Who may be named as an approver in the project: people who can see it and
 * change its tasks (the API checks the same when the request is made).
 */
export function useApprovalCandidates(projectId: string | undefined) {
  return useQuery({
    queryKey: taskApprovalKeys.candidates(projectId ?? ""),
    queryFn: () => getApprovalCandidates(projectId ?? ""),
    enabled: Boolean(projectId),
    staleTime: 60_000,
  });
}

export function useApprovalSettings(projectId: string | undefined) {
  return useQuery({
    queryKey: taskApprovalKeys.settings(projectId ?? ""),
    queryFn: () => getApprovalSettings(projectId ?? ""),
    enabled: Boolean(projectId),
    staleTime: 60_000,
  });
}

export function useMyApprovals(
  workspaceId: string,
  filter: "awaiting" | "requested",
) {
  return useQuery({
    queryKey: taskApprovalKeys.mine(workspaceId, filter),
    queryFn: () => getMyApprovals(workspaceId, filter),
    enabled: Boolean(workspaceId),
  });
}
