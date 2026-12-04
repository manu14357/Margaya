import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import updateTaskPosition from "@/fetchers/task/update-task-position";
import { blockedWriteMessage } from "@/lib/task-approval/errors";
import { toast } from "@/lib/toast";
import useProjectStore from "@/store/project";
import type { ProjectWithTasks } from "@/types/project";
import { boardTaskEdit } from "./board-task-edit";
import { invalidateAfterStatusChange } from "./use-update-task-status";

export type TaskPlacement = {
  id: string;
  projectId: string;
  position: number;
  /** Only for the task that changes column; a reorder leaves it out. */
  status?: string;
};

/**
 * Places a task after a drag. It sends only the position and, for the card
 * that changed column, the status: the board's copy of every other field may
 * be stale, and writing it back would undo someone else's newer edit.
 */
export function useUpdateTaskPosition() {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  // One drop writes many cards; if they all fail, one message is enough.
  const failureToastRef = useRef<string | undefined>(undefined);
  // The board cache follows the drop at once, so its copy in the store is
  // not overwritten with the old order before the reload.
  const board = boardTaskEdit<
    Awaited<ReturnType<typeof updateTaskPosition>>,
    TaskPlacement
  >(queryClient, ({ id, projectId, position, status }) => ({
    projectId,
    taskId: id,
    patch: status === undefined ? { position } : { position, status },
  }));

  return useMutation({
    mutationFn: ({ id, position, status }: TaskPlacement) =>
      updateTaskPosition(id, { position, status }),
    meta: { refreshTaskQueries: true },
    onMutate: board.onMutate,
    onSuccess: (data, { id, projectId, status }, context) => {
      board.onSaved(data, context);
      if (status !== undefined) {
        invalidateAfterStatusChange(queryClient, { id, projectId });
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["task", id] });
    },
    onError: (error, { projectId }, context) => {
      board.onFailed(context);
      // The board draws the store's optimistic copy, and a refetch that finds
      // nothing new does not replace it, so the card has to be put back here.
      const saved = queryClient.getQueryData<ProjectWithTasks>([
        "tasks",
        projectId,
      ]);
      const { project, setProject } = useProjectStore.getState();
      if (saved && project?.id === projectId) setProject(saved);

      toast.dismiss(failureToastRef.current);
      // A locked task or a column that needs an approval says why.
      failureToastRef.current = toast.error(
        blockedWriteMessage(error) ?? t("tasks:update.error"),
      );
    },
  });
}
