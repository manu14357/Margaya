import { useMutation, useQueryClient } from "@tanstack/react-query";
import createTask, {
  type CreateTaskRequest,
} from "@/fetchers/task/create-task";
import { invalidateDeliveryQueries } from "@/hooks/mutations/delivery/invalidate-delivery-queries";
import { scheduleBoardRefresh } from "@/lib/board-cache";
import {
  addQueuedTaskToBoard,
  isQueuedTask,
  queuedTask,
} from "@/lib/offline-tasks/optimistic";
import { sendOrQueue } from "@/lib/offline-tasks/runtime";

export type CreateTaskVariables = CreateTaskRequest & {
  /**
   * Labels to put on the task when it is created offline (the outbox adds
   * them once it syncs); online, the caller adds them itself.
   */
  offlineLabels?: { name: string; color: string }[];
  /** The workspace, needed for those labels. */
  workspaceId?: string;
};

function useCreateTask() {
  const queryClient = useQueryClient();

  return useMutation({
    meta: { refreshTaskQueries: true },
    // Runs offline too: a task made without a connection is queued.
    networkMode: "always",
    mutationFn: async ({
      title,
      description,
      assigneeIds,
      projectId,
      status,
      startDate,
      dueDate,
      priority,
      customFields,
      parentId,
      isMilestone,
      aiAssist,
      offlineLabels,
      workspaceId,
    }: CreateTaskVariables) => {
      const outcome = await sendOrQueue({
        change: {
          kind: "task.create",
          workspaceId: workspaceId ?? null,
          projectId,
          taskId: null,
          summary: title,
          payload: {
            projectId,
            title,
            description,
            status,
            priority,
            assigneeIds: assigneeIds ?? [],
            startDate,
            dueDate,
            customFields,
            parentId,
            workspaceId,
            labels: offlineLabels,
          },
        },
        direct: (idempotencyKey) =>
          createTask(
            title,
            description,
            projectId,
            assigneeIds,
            status,
            startDate ? new Date(startDate) : undefined,
            dueDate ? new Date(dueDate) : undefined,
            priority,
            customFields,
            parentId,
            isMilestone,
            aiAssist,
            idempotencyKey,
          ),
      });
      if (!outcome.queued) return outcome.data;
      const task = queuedTask(outcome.item, {
        title,
        description,
        projectId,
        status,
        priority,
        startDate,
        dueDate,
        assigneeIds,
        labels: offlineLabels,
      });
      addQueuedTaskToBoard(queryClient, task);
      return task as unknown as Awaited<ReturnType<typeof createTask>>;
    },
    onSuccess: (data, variables) => {
      // A queued task is already on its board; it syncs later.
      if (isQueuedTask(data)) return;
      scheduleBoardRefresh(queryClient, variables.projectId);
      void queryClient.invalidateQueries({
        queryKey: ["custom-field-values", variables.projectId],
      });
      // The project's forecast counts its open tasks.
      invalidateDeliveryQueries(queryClient, variables.projectId);
      if (variables.parentId) {
        // The parent's sub-task list, both tasks' history and the timeline's
        // relation lines, as linking them separately would refresh.
        for (const taskId of [variables.parentId, data.id]) {
          void queryClient.invalidateQueries({
            queryKey: ["task-relations", taskId],
          });
          void queryClient.invalidateQueries({
            queryKey: ["activities", taskId],
          });
        }
        void queryClient.invalidateQueries({
          queryKey: ["task-relations", "project"],
        });
      }
    },
  });
}

export default useCreateTask;
