import { useMutation, useQueryClient } from "@tanstack/react-query";
import updateTaskDescription, {
  type DescriptionEdit,
} from "@/fetchers/task/update-task-description";
import { descriptionVersionKeys } from "@/hooks/queries/task-description-version/keys";
import { boardTaskEdit } from "./board-task-edit";

export function useUpdateTaskDescription() {
  const queryClient = useQueryClient();
  // Board cards count the description's checklist items.
  const board = boardTaskEdit<
    Awaited<ReturnType<typeof updateTaskDescription>>,
    DescriptionEdit
  >(queryClient, (task) => ({
    projectId: task.projectId,
    taskId: task.id,
    patch: { description: task.description, descriptionDeferred: false },
  }));

  return useMutation({
    mutationFn: (task: DescriptionEdit) => updateTaskDescription(task.id, task),
    meta: { refreshTaskQueries: true },
    onMutate: board.onMutate,
    onSuccess: (data, variables, context) => {
      board.onSaved(data, context);
      // At once: the editor starts the next edit from the task in the cache.
      queryClient.setQueryData<{ description: string | null }>(
        ["task", variables.id],
        (task) => task && { ...task, description: variables.description ?? "" },
      );
      queryClient.invalidateQueries({ queryKey: ["task", variables.id] });
      queryClient.invalidateQueries({ queryKey: ["activities", variables.id] });
      queryClient.invalidateQueries({
        queryKey: descriptionVersionKeys.list(variables.id),
      });
    },
    onError: (_error, variables, context) => {
      board.onFailed(context);
      // Refused because someone else saved: load what they wrote.
      queryClient.invalidateQueries({ queryKey: ["task", variables.id] });
    },
  });
}
