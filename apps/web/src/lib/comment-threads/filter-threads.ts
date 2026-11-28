import type { CommentThread, ThreadFilter } from "@/types/comment-thread";

const MENTION = /<margaya-mention[^>]*\bid="([^"]+)"/gi;

/** Whether comment markdown mentions the person (its mention tags). */
function mentions(content: string, userId: string): boolean {
  for (const match of content.matchAll(MENTION)) {
    if (match[1] === userId) return true;
  }
  return false;
}

/** Whether the person started, joined or is mentioned in the thread. */
export function involves(
  thread: Pick<CommentThread, "createdBy" | "comments">,
  userId: string,
): boolean {
  return (
    thread.createdBy?.id === userId ||
    thread.comments.some(
      (comment) =>
        comment.userId === userId || mentions(comment.content, userId),
    )
  );
}

/**
 * The threads one filter shows: open, resolved, the person's own (open or
 * not) or all.
 */
export function filterThreads(
  threads: readonly CommentThread[],
  filter: ThreadFilter,
  userId: string | null,
): CommentThread[] {
  switch (filter) {
    case "open":
      return threads.filter((thread) => !thread.resolvedAt);
    case "resolved":
      return threads.filter((thread) => Boolean(thread.resolvedAt));
    case "mine":
      return userId ? threads.filter((thread) => involves(thread, userId)) : [];
    default:
      return [...threads];
  }
}

/** How many threads are open: the count on the comments button. */
export function openThreadCount(
  threads: readonly CommentThread[] | undefined,
): number {
  return threads?.filter((thread) => !thread.resolvedAt).length ?? 0;
}
