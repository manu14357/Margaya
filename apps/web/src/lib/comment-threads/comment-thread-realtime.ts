import type { QueryClient } from "@tanstack/react-query";
import { commentThreadQueryKeys } from "@/hooks/queries/comment-thread/comment-thread-query-keys";

type Hint = { type?: unknown; pageId?: unknown; whiteboardId?: unknown };

export const COMMENT_THREADS_CHANGED = "COMMENT_THREADS_CHANGED";

/**
 * Applies a COMMENT_THREADS_CHANGED hint from the project socket: the
 * page's or board's threads refetch (ids only travel). Returns false for any
 * other message.
 */
export function handleCommentThreadHint(
  queryClient: QueryClient,
  message: Hint,
): boolean {
  if (message.type !== COMMENT_THREADS_CHANGED) return false;
  if (typeof message.pageId === "string") {
    void queryClient.invalidateQueries({
      queryKey: commentThreadQueryKeys.list({
        type: "page",
        id: message.pageId,
      }),
    });
  } else if (typeof message.whiteboardId === "string") {
    void queryClient.invalidateQueries({
      queryKey: commentThreadQueryKeys.list({
        type: "whiteboard",
        id: message.whiteboardId,
      }),
    });
  }
  return true;
}
