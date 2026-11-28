import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createCommentThread,
  deleteCommentThread,
  deleteThreadComment,
  replyToCommentThread,
  setCommentThreadResolved,
  setThreadCommentReaction,
  updateThreadComment,
} from "@/fetchers/comment-thread/comment-threads";
import { commentThreadQueryKeys } from "@/hooks/queries/comment-thread/comment-thread-query-keys";
import { pageQueryKeys } from "@/hooks/queries/page/page-query-keys";
import type {
  CommentTarget,
  CommentThread,
  CommentThreadList,
  NewThreadAnchor,
} from "@/types/comment-thread";

// None of these can change a task, so the global task refresh stays off.
const meta = { refreshTaskQueries: false };

/**
 * This tab refreshes itself (the socket skips the tab that made a change):
 * the returned thread goes into the list at once, then the list refetches.
 */
function useRefresh(target: CommentTarget) {
  const queryClient = useQueryClient();
  const key = commentThreadQueryKeys.list(target);
  return {
    put(thread: CommentThread) {
      queryClient.setQueryData<CommentThreadList>(key, (current) => {
        if (!current) return current;
        const exists = current.threads.some((item) => item.id === thread.id);
        return {
          ...current,
          threads: exists
            ? current.threads.map((item) =>
                item.id === thread.id ? thread : item,
              )
            : [...current.threads, thread],
        };
      });
    },
    drop(threadId: string) {
      queryClient.setQueryData<CommentThreadList>(key, (current) =>
        current
          ? {
              ...current,
              threads: current.threads.filter((item) => item.id !== threadId),
            }
          : current,
      );
    },
    settle() {
      void queryClient.invalidateQueries({ queryKey: key });
      // Commenting on a page starts watching it.
      if (target.type === "page") {
        void queryClient.invalidateQueries({
          queryKey: pageQueryKeys.subscription(target.id),
        });
      }
    },
  };
}

export function useCreateCommentThread(target: CommentTarget) {
  const refresh = useRefresh(target);
  return useMutation({
    meta,
    mutationFn: (input: { content: string; anchor?: NewThreadAnchor }) =>
      createCommentThread(target, input),
    onSuccess: refresh.put,
    onSettled: refresh.settle,
  });
}

export function useReplyToCommentThread(target: CommentTarget) {
  const refresh = useRefresh(target);
  return useMutation({
    meta,
    mutationFn: ({
      threadId,
      content,
    }: {
      threadId: string;
      content: string;
    }) => replyToCommentThread(target, threadId, content),
    onSuccess: refresh.put,
    onSettled: refresh.settle,
  });
}

export function useUpdateThreadComment(target: CommentTarget) {
  const refresh = useRefresh(target);
  return useMutation({
    meta,
    mutationFn: ({
      threadId,
      commentId,
      content,
    }: {
      threadId: string;
      commentId: string;
      content: string;
    }) => updateThreadComment(target, threadId, commentId, content),
    onSuccess: refresh.put,
    onSettled: refresh.settle,
  });
}

export function useDeleteThreadComment(target: CommentTarget) {
  const refresh = useRefresh(target);
  return useMutation({
    meta,
    mutationFn: ({
      threadId,
      commentId,
    }: {
      threadId: string;
      commentId: string;
    }) => deleteThreadComment(target, threadId, commentId),
    onSettled: refresh.settle,
  });
}

export function useResolveCommentThread(target: CommentTarget) {
  const refresh = useRefresh(target);
  return useMutation({
    meta,
    mutationFn: ({
      threadId,
      resolved,
    }: {
      threadId: string;
      resolved: boolean;
    }) => setCommentThreadResolved(target, threadId, resolved),
    onSuccess: refresh.put,
    onSettled: refresh.settle,
  });
}

export function useDeleteCommentThread(target: CommentTarget) {
  const refresh = useRefresh(target);
  return useMutation({
    meta,
    mutationFn: (threadId: string) => deleteCommentThread(target, threadId),
    onSuccess: (_result, threadId) => refresh.drop(threadId),
    onSettled: refresh.settle,
  });
}

export function useToggleThreadReaction(target: CommentTarget) {
  const refresh = useRefresh(target);
  return useMutation({
    meta,
    mutationFn: ({
      threadId,
      commentId,
      emoji,
      reacted,
    }: {
      threadId: string;
      commentId: string;
      emoji: string;
      /** I have this reaction now: the toggle removes it. */
      reacted: boolean;
    }) =>
      setThreadCommentReaction(target, threadId, commentId, emoji, !reacted),
    onSuccess: refresh.put,
    onSettled: refresh.settle,
  });
}
