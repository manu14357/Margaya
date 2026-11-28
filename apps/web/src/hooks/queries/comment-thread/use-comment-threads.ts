import { useQuery } from "@tanstack/react-query";
import { listCommentThreads } from "@/fetchers/comment-thread/comment-threads";
import type { CommentTarget } from "@/types/comment-thread";
import { commentThreadQueryKeys } from "./comment-thread-query-keys";

/** A page's or board's comment threads, oldest first, and canComment. */
export function useCommentThreads(target: CommentTarget, enabled = true) {
  return useQuery({
    queryKey: commentThreadQueryKeys.list(target),
    queryFn: () => listCommentThreads(target),
    enabled: enabled && Boolean(target.id),
  });
}
