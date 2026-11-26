import type { CommentAnchorKind, CommentTargetType } from "./types";
import { PAGE_ANCHOR_KINDS, WHITEBOARD_ANCHOR_KINDS } from "./types";

// Comment thread rules (C3). Pure functions: the controllers load rows,
// these decide.

export const THREAD_MESSAGES = {
  threadNotFound: "Comment thread not found",
  commentNotFound: "Comment not found",
  forbidden: "You can't comment here",
  archived: "This is archived. Restore it to comment.",
  editForbidden: "Only the comment's author can edit it",
  deleteForbidden: "Only the comment's author or an admin can delete it",
  threadDeleteForbidden:
    "Only the person who started the thread or an admin can delete it",
  firstComment: "Delete the thread to remove its first comment",
  anchorKind: "This anchor doesn't fit here",
  tooManyThreads: "This has reached the limit of 2,000 comment threads",
  tooManyComments: "This thread has reached the limit of 500 comments",
  unsupportedReaction: "Unsupported reaction",
} as const;

export const THREAD_LIMITS = {
  commentLength: 20_000,
  quoteLength: 500,
  /** Base64 of an encoded Yjs relative position. */
  relativePositionLength: 512,
  elementIdLength: 128,
  threadsPerTarget: 2_000,
  commentsPerThread: 500,
} as const;

/** What the caller may do on one page or board, read once per request. */
export type ThreadCaller = {
  userId: string;
  /** Add threads, reply, react, resolve and reopen. */
  canComment: boolean;
  /** Has the edit permission (page:update / whiteboard:update). */
  canUpdate: boolean;
  /** Moderates: deletes anyone's comments and threads. */
  isManager: boolean;
  /** Why commenting is off, when it is: forbidden (403) or archived (409). */
  blocked: "forbidden" | "archived" | null;
};

export function anchorKindFits(
  target: CommentTargetType,
  kind: CommentAnchorKind,
): boolean {
  const kinds: readonly string[] =
    target === "page" ? PAGE_ANCHOR_KINDS : WHITEBOARD_ANCHOR_KINDS;
  return kinds.includes(kind);
}

export function canEditThreadComment(
  comment: { userId: string | null },
  caller: ThreadCaller,
): boolean {
  return comment.userId === caller.userId && caller.canComment;
}

export function canDeleteThreadComment(
  comment: { userId: string | null },
  caller: ThreadCaller,
): boolean {
  return (
    (comment.userId === caller.userId && caller.canUpdate) || caller.isManager
  );
}

export function canDeleteThread(
  thread: { createdById: string | null },
  caller: ThreadCaller,
): boolean {
  return (
    (thread.createdById === caller.userId && caller.canUpdate) ||
    caller.isManager
  );
}
