import { useMutation, useQueryClient } from "@tanstack/react-query";
import createComment, {
  type CreateCommentRequest,
} from "@/fetchers/comment/create-comment";
import {
  isQueuedComment,
  type QueuedComment,
} from "@/lib/offline-tasks/optimistic";
import { sendOrQueue } from "@/lib/offline-tasks/runtime";

function useCreateComment() {
  const queryClient = useQueryClient();

  return useMutation({
    // Runs offline too: the comment is queued.
    networkMode: "always",
    mutationFn: async (variables: CreateCommentRequest) => {
      const outcome = await sendOrQueue({
        change: {
          kind: "comment.create",
          taskId: variables.taskId,
          summary: variables.comment,
          payload: {
            taskId: variables.taskId,
            comment: variables.comment,
            parentId: variables.parentId,
            visibility: variables.visibility,
          },
        },
        direct: (idempotencyKey) =>
          createComment({ ...variables, idempotencyKey }),
      });
      if (!outcome.queued) return outcome.data;
      return { queued: true, outboxId: outcome.item.id } as QueuedComment;
    },
    onSuccess: (data, { taskId }) => {
      if (isQueuedComment(data)) return;
      // Commenting subscribes the author to the task.
      void queryClient.invalidateQueries({
        queryKey: ["task-subscription", taskId],
      });
      void queryClient.invalidateQueries({ queryKey: ["reactions", taskId] });
    },
  });
}

export default useCreateComment;
