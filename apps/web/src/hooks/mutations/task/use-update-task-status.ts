import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import updateTaskStatus from "@/fetchers/task/update-task-status";
import { taskApprovalKeys } from "@/hooks/queries/task-approval/task-approval-query-keys";
import { scheduleBoardRefresh } from "@/lib/board-cache";
import { sendOrQueue } from "@/lib/offline-tasks/runtime";
import type Task from "@/types/task";
import { boardTaskEdit } from "./board-task-edit";
import { invalidatePlanningProgress } from "./invalidate-planning-progress";

/**
 * What a status change touches: the task, its board, project counts,
 * relation rows (they show status) and planning progress. Notifications
 * reach this tab through the user socket.
 */
export function invalidateAfterStatusChange(
  queryClient: QueryClient,
  task: Pick<Task, "id" | "projectId">,
) {
  queryClient.invalidateQueries({ queryKey: ["task", task.id] });
  scheduleBoardRefresh(queryClient, task.projectId);
  queryClient.invalidateQueries({ queryKey: ["projects"] });
  queryClient.invalidateQueries({ queryKey: ["activities", task.id] });
  queryClient.invalidateQueries({ queryKey: ["task-relations"] });
  // Moving into or out of a locking column changes the task's lock.
  queryClient.invalidateQueries({ queryKey: taskApprovalKeys.task(task.id) });
  invalidatePlanningProgress(queryClient, task.projectId);
}

export function useUpdateTaskStatus() {
  const queryClient = useQueryClient();
  const board = boardTaskEdit<
    Awaited<ReturnType<typeof updateTaskStatus>>,
    Task
  >(queryClient, (task) => ({
    projectId: task.projectId,
    taskId: task.id,
    patch: { status: task.status },
  }));

  return useMutation({
    mutationFn: async (task: Task) => {
      const outcome = await sendOrQueue({
        change: {
          kind: "task.status",
          projectId: task.projectId,
          taskId: task.id,
          summary: task.title,
          payload: { taskId: task.id, status: task.status },
        },
        direct: () => updateTaskStatus(task.id, task),
      });
      // Queued offline: the board already shows the move.
      return outcome.queued
        ? (task as unknown as Awaited<ReturnType<typeof updateTaskStatus>>)
        : outcome.data;
    },
    meta: { refreshTaskQueries: true },
    // Runs offline too: the move is queued.
    networkMode: "always",
    onMutate: board.onMutate,
    onSuccess: (data, variables, context) => {
      board.onSaved(data, context);
      invalidateAfterStatusChange(queryClient, variables);
    },
    onError: (_error, _variables, context) => board.onFailed(context),
  });
}
