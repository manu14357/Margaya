import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type ApprovalDecision,
  type ApprovalSettingsInput,
  cancelTaskApproval,
  decideTaskApproval,
  type RequestApprovalInput,
  reopenLockedTask,
  requestTaskApproval,
  type TaskApprovals,
  updateApprovalSettings,
} from "@/fetchers/task-approval";
import { taskApprovalKeys } from "@/hooks/queries/task-approval/task-approval-query-keys";

// The tab that changes an approval refreshes itself here; other tabs and
// people follow the project socket's TASK_APPROVALS_UPDATED hint.
function useSettle(taskId: string) {
  const queryClient = useQueryClient();
  return (data: TaskApprovals) => {
    queryClient.setQueryData(taskApprovalKeys.task(taskId), data);
    queryClient.invalidateQueries({ queryKey: taskApprovalKeys.all });
    queryClient.invalidateQueries({ queryKey: ["activities", taskId] });
  };
}

export function useRequestTaskApproval(taskId: string) {
  const settle = useSettle(taskId);
  return useMutation({
    mutationFn: (input: RequestApprovalInput) =>
      requestTaskApproval(taskId, input),
    onSuccess: settle,
  });
}

export function useDecideTaskApproval(taskId: string) {
  const settle = useSettle(taskId);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      requestId: string;
      decision: ApprovalDecision;
      comment?: string;
      expectedFingerprint?: string;
    }) => decideTaskApproval(taskId, input),
    onSuccess: settle,
    // A refused decision (the task changed, the request moved on) shows the
    // current state, so the approver reviews what is there now.
    onError: () =>
      queryClient.invalidateQueries({
        queryKey: taskApprovalKeys.task(taskId),
      }),
  });
}

export function useCancelTaskApproval(taskId: string) {
  const settle = useSettle(taskId);
  return useMutation({
    mutationFn: (requestId: string) => cancelTaskApproval(taskId, requestId),
    onSuccess: settle,
  });
}

export function useReopenLockedTask(taskId: string) {
  const settle = useSettle(taskId);
  return useMutation({
    mutationFn: (input: { status: string; reason: string }) =>
      reopenLockedTask(taskId, input),
    onSuccess: settle,
    // The task changed column: boards and lists refresh.
    meta: { refreshTaskQueries: true },
  });
}

export function useUpdateApprovalSettings(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (columns: ApprovalSettingsInput) =>
      updateApprovalSettings(projectId, columns),
    onSuccess: (data) => {
      queryClient.setQueryData(taskApprovalKeys.settings(projectId), data);
      queryClient.invalidateQueries({ queryKey: taskApprovalKeys.all });
    },
  });
}
