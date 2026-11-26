import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { pageThreadTarget } from "../comment-thread/page-target";
import { canEditThreadComment } from "../comment-thread/rules";
import {
  createThread,
  deleteThread,
  deleteThreadComment,
  updateThreadComment,
} from "../comment-thread/store";
import db from "../database";
import {
  commentThreadTable,
  threadCommentTable,
  userTable,
} from "../database/schema";
import { PAGE_MESSAGES, type PageCaller } from "./rules";

// The flat comment routes (/page/{id}/comments), kept for API clients from
// before threads. They read and write the page's threads (comment-thread/):
// listing gives every comment of every thread, adding starts a page-level
// thread, and deleting a thread's first comment deletes the thread. Like
// task comments they need page:update; a viewer can read them. Public links
// never show them.

type FlatComment = {
  id: string;
  pageId: string;
  userId: string | null;
  content: string;
  createdAt: Date;
  updatedAt: Date;
  user: { name: string; image: string | null } | null;
  canEdit: boolean;
  canDelete: boolean;
};

/** Every comment on the page's threads, oldest first, with its author. */
export async function listPageComments(
  pageId: string,
  caller: PageCaller,
): Promise<FlatComment[]> {
  const target = await pageThreadTarget(pageId, caller);
  const rows = await db
    .select({
      comment: threadCommentTable,
      threadCreatorId: commentThreadTable.createdById,
      name: userTable.name,
      image: userTable.image,
    })
    .from(threadCommentTable)
    .innerJoin(
      commentThreadTable,
      eq(commentThreadTable.id, threadCommentTable.threadId),
    )
    .leftJoin(userTable, eq(userTable.id, threadCommentTable.userId))
    .where(eq(commentThreadTable.pageId, pageId))
    .orderBy(asc(threadCommentTable.createdAt), asc(threadCommentTable.id));
  const { caller: threadCaller } = target;
  return rows.map(({ comment, name, image }) => ({
    id: comment.id,
    pageId,
    userId: comment.userId,
    content: comment.content,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    user: name === null ? null : { name, image: image ?? null },
    canEdit: canEditThreadComment(comment, threadCaller),
    canDelete:
      (comment.userId === caller.userId && caller.canUpdate) ||
      caller.isManager,
  }));
}

async function flatComment(
  pageId: string,
  commentId: string,
  caller: PageCaller,
) {
  const comments = await listPageComments(pageId, caller);
  const comment = comments.find((row) => row.id === commentId);
  if (!comment) {
    throw new HTTPException(404, { message: PAGE_MESSAGES.commentNotFound });
  }
  return comment;
}

/** The thread a comment of this page belongs to, and whether it opened it. */
async function threadOf(pageId: string, commentId: string) {
  const [row] = await db
    .select({ threadId: threadCommentTable.threadId })
    .from(threadCommentTable)
    .innerJoin(
      commentThreadTable,
      eq(commentThreadTable.id, threadCommentTable.threadId),
    )
    .where(
      and(
        eq(threadCommentTable.id, commentId),
        eq(commentThreadTable.pageId, pageId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new HTTPException(404, { message: PAGE_MESSAGES.commentNotFound });
  }
  const [first] = await db
    .select({ id: threadCommentTable.id })
    .from(threadCommentTable)
    .where(eq(threadCommentTable.threadId, row.threadId))
    .orderBy(asc(threadCommentTable.createdAt), asc(threadCommentTable.id))
    .limit(1);
  return { threadId: row.threadId, isFirst: first?.id === commentId };
}

/** Adds a comment as a new page-level thread. */
export async function createPageComment(
  pageId: string,
  content: string,
  caller: PageCaller,
) {
  const target = await pageThreadTarget(pageId, caller);
  const thread = await createThread(target, { content });
  const first = thread.comments[0];
  if (!first) {
    throw new HTTPException(500, { message: "Failed to save the comment" });
  }
  return flatComment(pageId, first.id, caller);
}

/** Edits a comment: its author only, while the page takes comments. */
export async function updatePageComment(
  pageId: string,
  commentId: string,
  content: string,
  caller: PageCaller,
) {
  const target = await pageThreadTarget(pageId, caller);
  const { threadId } = await threadOf(pageId, commentId);
  await updateThreadComment(target, threadId, commentId, content);
  return flatComment(pageId, commentId, caller);
}

/** Deletes a comment (a thread's first one takes the thread with it). */
export async function deletePageComment(
  pageId: string,
  commentId: string,
  caller: PageCaller,
) {
  const target = await pageThreadTarget(pageId, caller);
  const { threadId, isFirst } = await threadOf(pageId, commentId);
  if (isFirst) {
    const [comment] = await db
      .select({ userId: threadCommentTable.userId })
      .from(threadCommentTable)
      .where(eq(threadCommentTable.id, commentId))
      .limit(1);
    const allowed =
      (comment?.userId === caller.userId && caller.canUpdate) ||
      caller.isManager;
    if (!allowed) {
      throw new HTTPException(403, {
        message: PAGE_MESSAGES.commentDeleteForbidden,
      });
    }
    // The first comment's author may take the thread down, as before.
    await deleteThread(
      { ...target, caller: { ...target.caller, isManager: true } },
      threadId,
    );
  } else {
    await deleteThreadComment(target, threadId, commentId);
  }
  return { id: commentId, pageId };
}
