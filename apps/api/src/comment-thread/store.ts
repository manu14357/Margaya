import { and, asc, count, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  commentThreadTable,
  threadCommentReactionTable,
  threadCommentTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { newlyMentionedIds } from "../mention/diff";
import { groupReactions, isReactionEmoji } from "../reaction/emoji";
import { plainTextPreview } from "../utils/plain-text-preview";
import {
  anchorKindFits,
  canDeleteThread,
  canDeleteThreadComment,
  canEditThreadComment,
  THREAD_LIMITS,
  THREAD_MESSAGES,
  type ThreadCaller,
} from "./rules";
import type {
  CommentAnchorKind,
  CommentTargetType,
  CommentThreadAnchor,
} from "./types";

// Comment threads on a page or a whiteboard (C3). The page and board
// adapters (page-target.ts, whiteboard-target.ts) check access and build a
// ThreadTarget; everything below is shared. Events carry ids and a short
// preview only, never whole comments.

type Writer = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type ThreadTarget = {
  type: CommentTargetType;
  id: string;
  workspaceId: string;
  caller: ThreadCaller;
  /** Ids for every event: `pageId` or `whiteboardId`, projectId, workspaceId, userId. */
  eventPayload: Record<string, unknown>;
  /** People who start following the target when they comment or are mentioned. */
  follow?: (userIds: string[], tx: Writer) => Promise<void>;
  /** Of these members, who can see the target; omitted, all of them. */
  visibleTo?: (userIds: string[]) => Promise<string[]>;
};

type ThreadRow = typeof commentThreadTable.$inferSelect;
type CommentRow = typeof threadCommentTable.$inferSelect;

export type ThreadAnchorInput = {
  kind: CommentAnchorKind;
  start?: string;
  end?: string;
  elementId?: string;
  x?: number;
  y?: number;
  quote?: string;
};

function targetColumn(target: Pick<ThreadTarget, "type">) {
  return target.type === "page"
    ? commentThreadTable.pageId
    : commentThreadTable.whiteboardId;
}

function eventName(target: ThreadTarget, action: string) {
  return `${target.type}.${action}`;
}

function assertCanComment(caller: ThreadCaller) {
  if (caller.canComment) return;
  if (caller.blocked === "archived") {
    throw new HTTPException(409, { message: THREAD_MESSAGES.archived });
  }
  throw new HTTPException(403, { message: THREAD_MESSAGES.forbidden });
}

/**
 * Mentions can name anyone in the text; only workspace members who can see
 * the target count.
 */
async function mentionedMembers(
  target: Pick<ThreadTarget, "workspaceId" | "visibleTo">,
  previous: string | null,
  content: string,
  actorId: string,
) {
  const { workspaceId } = target;
  const ids = newlyMentionedIds(previous, content, actorId);
  if (ids.length === 0) return [];
  const rows = await db
    .select({ userId: workspaceUserTable.userId })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        inArray(workspaceUserTable.userId, ids),
      ),
    );
  const members = rows.map((row) => row.userId);
  return target.visibleTo ? target.visibleTo(members) : members;
}

/** The stored anchor for a request's anchor: only the fields its kind uses. */
export function storedAnchor(
  type: CommentTargetType,
  input: ThreadAnchorInput | undefined,
): {
  anchorKind: CommentAnchorKind;
  anchor: CommentThreadAnchor | null;
  quote: string | null;
} {
  const kind: CommentAnchorKind =
    input?.kind ?? (type === "page" ? "page" : "board");
  if (!anchorKindFits(type, kind)) {
    throw new HTTPException(400, { message: THREAD_MESSAGES.anchorKind });
  }
  const quote = input?.quote?.replace(/\s+/g, " ").trim() ?? "";
  const shortQuote =
    quote.length > THREAD_LIMITS.quoteLength
      ? `${quote.slice(0, THREAD_LIMITS.quoteLength - 1)}…`
      : quote;
  let anchor: CommentThreadAnchor | null = null;
  if (kind === "text") anchor = { start: input?.start, end: input?.end };
  if (kind === "block") anchor = { start: input?.start };
  if (kind === "element") {
    anchor = { elementId: input?.elementId, x: input?.x, y: input?.y };
  }
  if (kind === "point") anchor = { x: input?.x, y: input?.y };
  return { anchorKind: kind, anchor, quote: shortQuote || null };
}

async function loadThread(target: ThreadTarget, threadId: string) {
  const [thread] = await db
    .select()
    .from(commentThreadTable)
    .where(
      and(
        eq(commentThreadTable.id, threadId),
        eq(targetColumn(target), target.id),
      ),
    )
    .limit(1);
  if (!thread) {
    throw new HTTPException(404, { message: THREAD_MESSAGES.threadNotFound });
  }
  return thread;
}

async function loadComment(threadId: string, commentId: string) {
  const [comment] = await db
    .select()
    .from(threadCommentTable)
    .where(
      and(
        eq(threadCommentTable.id, commentId),
        eq(threadCommentTable.threadId, threadId),
      ),
    )
    .limit(1);
  if (!comment) {
    throw new HTTPException(404, { message: THREAD_MESSAGES.commentNotFound });
  }
  return comment;
}

async function firstCommentId(threadId: string) {
  const [first] = await db
    .select({ id: threadCommentTable.id })
    .from(threadCommentTable)
    .where(eq(threadCommentTable.threadId, threadId))
    .orderBy(asc(threadCommentTable.createdAt), asc(threadCommentTable.id))
    .limit(1);
  return first?.id ?? null;
}

type People = Map<string, { id: string; name: string; image: string | null }>;

async function peopleOf(ids: readonly (string | null)[]): Promise<People> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({ id: userTable.id, name: userTable.name, image: userTable.image })
    .from(userTable)
    .where(inArray(userTable.id, unique));
  return new Map(rows.map((row) => [row.id, row]));
}

/** Threads as responses, with their comments and reactions. */
async function toResponses(
  target: ThreadTarget,
  threads: readonly ThreadRow[],
) {
  if (threads.length === 0) return [];
  const threadIds = threads.map((thread) => thread.id);
  const comments = await db
    .select()
    .from(threadCommentTable)
    .where(inArray(threadCommentTable.threadId, threadIds))
    .orderBy(asc(threadCommentTable.createdAt), asc(threadCommentTable.id));
  const commentIds = comments.map((comment) => comment.id);
  const reactions =
    commentIds.length === 0
      ? []
      : await db
          .select({
            commentId: threadCommentReactionTable.commentId,
            emoji: threadCommentReactionTable.emoji,
            userId: threadCommentReactionTable.userId,
            name: userTable.name,
            image: userTable.image,
            createdAt: threadCommentReactionTable.createdAt,
          })
          .from(threadCommentReactionTable)
          .innerJoin(
            userTable,
            eq(userTable.id, threadCommentReactionTable.userId),
          )
          .where(inArray(threadCommentReactionTable.commentId, commentIds))
          .orderBy(
            asc(threadCommentReactionTable.createdAt),
            asc(threadCommentReactionTable.id),
          );
  const people = await peopleOf([
    ...threads.flatMap((thread) => [thread.createdById, thread.resolvedById]),
    ...comments.map((comment) => comment.userId),
  ]);

  const reactionsByComment = new Map<string, typeof reactions>();
  for (const row of reactions) {
    const list = reactionsByComment.get(row.commentId) ?? [];
    list.push(row);
    reactionsByComment.set(row.commentId, list);
  }
  const commentsByThread = new Map<string, CommentRow[]>();
  for (const comment of comments) {
    const list = commentsByThread.get(comment.threadId) ?? [];
    list.push(comment);
    commentsByThread.set(comment.threadId, list);
  }

  const { caller } = target;
  return threads.map((thread) => {
    const list = commentsByThread.get(thread.id) ?? [];
    const creator = thread.createdById
      ? (people.get(thread.createdById) ?? null)
      : null;
    const resolver = thread.resolvedById
      ? (people.get(thread.resolvedById) ?? null)
      : null;
    return {
      id: thread.id,
      targetType: target.type,
      pageId: thread.pageId,
      whiteboardId: thread.whiteboardId,
      anchorKind: thread.anchorKind as CommentAnchorKind,
      anchor: thread.anchor ?? null,
      quote: thread.quote,
      createdBy: creator,
      resolvedAt: thread.resolvedAt,
      resolvedBy: thread.resolvedAt ? resolver : null,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      canDelete: canDeleteThread(thread, caller),
      comments: list.map((comment, index) => {
        const author = comment.userId ? people.get(comment.userId) : null;
        return {
          id: comment.id,
          threadId: comment.threadId,
          userId: comment.userId,
          content: comment.content,
          createdAt: comment.createdAt,
          updatedAt: comment.updatedAt,
          user: author ? { name: author.name, image: author.image } : null,
          reactions: groupReactions(
            (reactionsByComment.get(comment.id) ?? []).map((row) => ({
              ...row,
              commentId: row.commentId,
            })),
            caller.userId,
          ),
          canEdit: canEditThreadComment(comment, caller),
          // The first comment goes with its thread.
          canDelete: index > 0 && canDeleteThreadComment(comment, caller),
        };
      }),
    };
  });
}

async function threadResponse(target: ThreadTarget, threadId: string) {
  const thread = await loadThread(target, threadId);
  const [response] = await toResponses(target, [thread]);
  if (!response) {
    throw new HTTPException(404, { message: THREAD_MESSAGES.threadNotFound });
  }
  return response;
}

export type CommentThreadResponse = Awaited<ReturnType<typeof threadResponse>>;

/** Every thread on the page or board, oldest first. */
export async function listThreads(target: ThreadTarget) {
  const threads = await db
    .select()
    .from(commentThreadTable)
    .where(eq(targetColumn(target), target.id))
    .orderBy(asc(commentThreadTable.createdAt), asc(commentThreadTable.id))
    .limit(THREAD_LIMITS.threadsPerTarget);
  return {
    canComment: target.caller.canComment,
    threads: await toResponses(target, threads),
  };
}

/** Starts a thread with its first comment. */
export async function createThread(
  target: ThreadTarget,
  input: { content: string; anchor?: ThreadAnchorInput },
) {
  const { caller } = target;
  assertCanComment(caller);
  const anchor = storedAnchor(target.type, input.anchor);
  const [existing] = await db
    .select({ value: count() })
    .from(commentThreadTable)
    .where(eq(targetColumn(target), target.id));
  if ((existing?.value ?? 0) >= THREAD_LIMITS.threadsPerTarget) {
    throw new HTTPException(409, { message: THREAD_MESSAGES.tooManyThreads });
  }
  const mentioned = await mentionedMembers(
    target,
    null,
    input.content,
    caller.userId,
  );

  const { thread, comment } = await db.transaction(async (tx) => {
    const [thread] = await tx
      .insert(commentThreadTable)
      .values({
        pageId: target.type === "page" ? target.id : null,
        whiteboardId: target.type === "whiteboard" ? target.id : null,
        ...anchor,
        createdById: caller.userId,
      })
      .returning();
    if (!thread) {
      throw new HTTPException(500, { message: "Failed to save the thread" });
    }
    const [comment] = await tx
      .insert(threadCommentTable)
      .values({
        threadId: thread.id,
        userId: caller.userId,
        content: input.content,
      })
      .returning();
    if (!comment) {
      throw new HTTPException(500, { message: "Failed to save the comment" });
    }
    await target.follow?.([caller.userId, ...mentioned], tx);
    return { thread, comment };
  });

  await publishEvent(eventName(target, "comment_created"), {
    ...target.eventPayload,
    threadId: thread.id,
    commentId: comment.id,
    isReply: false,
    commentPreview: plainTextPreview(input.content),
    newlyMentionedUserIds: mentioned,
  });
  return threadResponse(target, thread.id);
}

/** Adds a reply. Replying to a resolved thread reopens it. */
export async function replyToThread(
  target: ThreadTarget,
  threadId: string,
  content: string,
) {
  const { caller } = target;
  const thread = await loadThread(target, threadId);
  assertCanComment(caller);
  const [existing] = await db
    .select({ value: count() })
    .from(threadCommentTable)
    .where(eq(threadCommentTable.threadId, threadId));
  if ((existing?.value ?? 0) >= THREAD_LIMITS.commentsPerThread) {
    throw new HTTPException(409, { message: THREAD_MESSAGES.tooManyComments });
  }
  const mentioned = await mentionedMembers(
    target,
    null,
    content,
    caller.userId,
  );

  const comment = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(threadCommentTable)
      .values({ threadId, userId: caller.userId, content })
      .returning();
    if (!row) {
      throw new HTTPException(500, { message: "Failed to save the comment" });
    }
    await tx
      .update(commentThreadTable)
      .set({ resolvedAt: null, resolvedById: null, updatedAt: new Date() })
      .where(eq(commentThreadTable.id, threadId));
    await target.follow?.([caller.userId, ...mentioned], tx);
    return row;
  });

  await publishEvent(eventName(target, "comment_created"), {
    ...target.eventPayload,
    threadId,
    commentId: comment.id,
    isReply: true,
    commentPreview: plainTextPreview(content),
    newlyMentionedUserIds: mentioned,
  });
  if (thread.resolvedAt) {
    await publishEvent(eventName(target, "comment_thread_reopened"), {
      ...target.eventPayload,
      threadId,
    });
  }
  return threadResponse(target, threadId);
}

/** Edits a comment: its author only, while commenting is open. */
export async function updateThreadComment(
  target: ThreadTarget,
  threadId: string,
  commentId: string,
  content: string,
) {
  const { caller } = target;
  await loadThread(target, threadId);
  const comment = await loadComment(threadId, commentId);
  if (comment.userId !== caller.userId) {
    throw new HTTPException(403, { message: THREAD_MESSAGES.editForbidden });
  }
  assertCanComment(caller);
  const mentioned = await mentionedMembers(
    target,
    comment.content,
    content,
    caller.userId,
  );
  await db.transaction(async (tx) => {
    await tx
      .update(threadCommentTable)
      .set({ content })
      .where(eq(threadCommentTable.id, commentId));
    await tx
      .update(commentThreadTable)
      .set({ updatedAt: new Date() })
      .where(eq(commentThreadTable.id, threadId));
    await target.follow?.(mentioned, tx);
  });
  await publishEvent(eventName(target, "comment_updated"), {
    ...target.eventPayload,
    threadId,
    commentId,
    newlyMentionedUserIds: mentioned,
  });
  return threadResponse(target, threadId);
}

/** Deletes a reply: its author, or a moderator. */
export async function deleteThreadComment(
  target: ThreadTarget,
  threadId: string,
  commentId: string,
) {
  await loadThread(target, threadId);
  const comment = await loadComment(threadId, commentId);
  if (!canDeleteThreadComment(comment, target.caller)) {
    throw new HTTPException(403, { message: THREAD_MESSAGES.deleteForbidden });
  }
  if ((await firstCommentId(threadId)) === commentId) {
    throw new HTTPException(409, { message: THREAD_MESSAGES.firstComment });
  }
  await db
    .delete(threadCommentTable)
    .where(eq(threadCommentTable.id, commentId));
  await publishEvent(eventName(target, "comment_deleted"), {
    ...target.eventPayload,
    threadId,
    commentId,
  });
  return { id: commentId, threadId };
}

/** Resolves or reopens a thread; anyone who may comment can. */
export async function setThreadResolved(
  target: ThreadTarget,
  threadId: string,
  resolved: boolean,
) {
  const { caller } = target;
  const thread = await loadThread(target, threadId);
  assertCanComment(caller);
  if (Boolean(thread.resolvedAt) !== resolved) {
    await db
      .update(commentThreadTable)
      .set(
        resolved
          ? { resolvedAt: new Date(), resolvedById: caller.userId }
          : { resolvedAt: null, resolvedById: null },
      )
      .where(eq(commentThreadTable.id, threadId));
    await publishEvent(
      eventName(
        target,
        resolved ? "comment_thread_resolved" : "comment_thread_reopened",
      ),
      { ...target.eventPayload, threadId },
    );
  }
  return threadResponse(target, threadId);
}

/** Deletes a thread with every reply: its starter, or a moderator. */
export async function deleteThread(target: ThreadTarget, threadId: string) {
  const thread = await loadThread(target, threadId);
  if (!canDeleteThread(thread, target.caller)) {
    throw new HTTPException(403, {
      message: THREAD_MESSAGES.threadDeleteForbidden,
    });
  }
  await db
    .delete(commentThreadTable)
    .where(eq(commentThreadTable.id, threadId));
  await publishEvent(eventName(target, "comment_thread_deleted"), {
    ...target.eventPayload,
    threadId,
  });
  return { id: threadId };
}

/** Adds (on) or removes (off) the caller's reaction. Idempotent. */
export async function setThreadReaction(
  target: ThreadTarget,
  threadId: string,
  commentId: string,
  emoji: string,
  on: boolean,
) {
  const { caller } = target;
  if (!isReactionEmoji(emoji)) {
    throw new HTTPException(400, {
      message: THREAD_MESSAGES.unsupportedReaction,
    });
  }
  await loadThread(target, threadId);
  await loadComment(threadId, commentId);
  // Taking a reaction back stays possible after commenting closed.
  if (on) assertCanComment(caller);
  const changed = on
    ? await db
        .insert(threadCommentReactionTable)
        .values({ commentId, userId: caller.userId, emoji })
        .onConflictDoNothing()
        .returning({ id: threadCommentReactionTable.id })
    : await db
        .delete(threadCommentReactionTable)
        .where(
          and(
            eq(threadCommentReactionTable.commentId, commentId),
            eq(threadCommentReactionTable.userId, caller.userId),
            eq(threadCommentReactionTable.emoji, emoji),
          ),
        )
        .returning({ id: threadCommentReactionTable.id });
  if (changed.length > 0) {
    await publishEvent(eventName(target, "comment_reaction_changed"), {
      ...target.eventPayload,
      threadId,
      commentId,
    });
  }
  return threadResponse(target, threadId);
}

/** The people in a thread: who started it and everyone who replied. */
export async function threadParticipantIds(threadId: string) {
  const [thread] = await db
    .select({ createdById: commentThreadTable.createdById })
    .from(commentThreadTable)
    .where(eq(commentThreadTable.id, threadId))
    .limit(1);
  const rows = await db
    .selectDistinct({ userId: threadCommentTable.userId })
    .from(threadCommentTable)
    .where(eq(threadCommentTable.threadId, threadId));
  return [
    ...new Set(
      [thread?.createdById ?? null, ...rows.map((row) => row.userId)].filter(
        (id): id is string => Boolean(id),
      ),
    ),
  ];
}
