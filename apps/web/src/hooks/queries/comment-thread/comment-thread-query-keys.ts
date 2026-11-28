import type { CommentTarget } from "@/types/comment-thread";

// ["comment-threads"] prefixes every target's threads, so a reconnect can
// refresh them all; ["comment-threads", type, id] is one page's or board's.
export const commentThreadQueryKeys = {
  all: () => ["comment-threads"] as const,
  list: (target: CommentTarget) =>
    ["comment-threads", target.type, target.id] as const,
};
