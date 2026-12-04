import type { QueryClient } from "@tanstack/react-query";
import { taskApprovalKeys } from "@/hooks/queries/task-approval/task-approval-query-keys";

type Hint = { type?: unknown; projectId?: unknown; taskId?: unknown };

/**
 * Project-socket hints for approval records and lock-on-close (API
 * ws/index.ts). Returns true when the hint is only about approvals, so the
 * caller stops there. Task edits and column changes are also read here, as
 * they can make a task "changed since approval" or rename a locking column,
 * but those return false and the caller goes on.
 *
 * `schedule` batches the per-project summary refresh: a bulk edit sends one
 * TASK_UPDATED per task.
 */
export function handleApprovalHint(
  queryClient: QueryClient,
  message: Hint,
  schedule: (key: string, run: () => unknown) => void,
): boolean {
  const projectId =
    typeof message.projectId === "string" ? message.projectId : "";
  const taskId = typeof message.taskId === "string" ? message.taskId : "";
  const refreshSummary = () =>
    schedule(`approval-summary:${projectId}`, () =>
      queryClient.invalidateQueries({
        queryKey: taskApprovalKeys.summary(projectId),
      }),
    );

  switch (message.type) {
    case "TASK_APPROVALS_UPDATED":
      refreshSummary();
      queryClient.invalidateQueries({
        queryKey: ["task-approval", "mine"],
      });
      if (taskId) {
        queryClient.invalidateQueries({
          queryKey: taskApprovalKeys.task(taskId),
        });
        queryClient.invalidateQueries({ queryKey: ["activities", taskId] });
      }
      return true;
    case "APPROVAL_SETTINGS_UPDATED":
      queryClient.invalidateQueries({
        queryKey: taskApprovalKeys.settings(projectId),
      });
      // Every open task panel re-reads its lock.
      queryClient.invalidateQueries({ queryKey: ["task-approval", "task"] });
      return true;
    case "TASK_UPDATED":
    case "CUSTOM_FIELD_VALUES_UPDATED":
      if (!projectId) return false;
      refreshSummary();
      if (taskId) {
        queryClient.invalidateQueries({
          queryKey: taskApprovalKeys.task(taskId),
        });
      }
      return false;
    case "COLUMNS_UPDATED":
      if (projectId) {
        queryClient.invalidateQueries({
          queryKey: taskApprovalKeys.settings(projectId),
        });
      }
      return false;
    default:
      return false;
  }
}
