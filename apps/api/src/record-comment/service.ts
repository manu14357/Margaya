import { and, asc, eq } from "drizzle-orm";
import db from "../database";
import { recordCommentTable, userTable } from "../database/schema";

// Comments on app records: plain text, oldest first, one level (no
// threads). Authors edit their own; authors and anyone who may update the
// record delete. Kept small on purpose; mentions and notifications are not
// part of it yet.

export const MAX_RECORD_COMMENTS_LISTED = 500;

export type RecordRef = {
  workspaceId: string;
  recordType: string;
  recordId: string;
};

function recordWhere(ref: RecordRef) {
  return and(
    eq(recordCommentTable.workspaceId, ref.workspaceId),
    eq(recordCommentTable.recordType, ref.recordType),
    eq(recordCommentTable.recordId, ref.recordId),
  );
}

export async function listRecordComments(ref: RecordRef) {
  return db
    .select({
      id: recordCommentTable.id,
      content: recordCommentTable.content,
      userId: recordCommentTable.userId,
      authorName: userTable.name,
      authorImage: userTable.image,
      createdAt: recordCommentTable.createdAt,
      editedAt: recordCommentTable.editedAt,
    })
    .from(recordCommentTable)
    .leftJoin(userTable, eq(userTable.id, recordCommentTable.userId))
    .where(recordWhere(ref))
    .orderBy(asc(recordCommentTable.createdAt), asc(recordCommentTable.id))
    .limit(MAX_RECORD_COMMENTS_LISTED);
}

export type CommentRow = Awaited<ReturnType<typeof listRecordComments>>[number];

export function toRecordComment(
  row: CommentRow,
  viewerId: string,
  mayModerate: boolean,
) {
  const own = row.userId === viewerId;
  return {
    id: row.id,
    content: row.content,
    author:
      row.userId && row.authorName !== null
        ? { id: row.userId, name: row.authorName, image: row.authorImage }
        : null,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
    canEdit: own,
    canDelete: own || mayModerate,
  };
}

export async function addRecordComment(
  ref: RecordRef,
  userId: string,
  content: string,
) {
  const [row] = await db
    .insert(recordCommentTable)
    .values({ ...ref, userId, content })
    .returning({ id: recordCommentTable.id });
  if (!row) throw new Error("The comment was not written");
  return row.id;
}

export async function loadRecordComment(ref: RecordRef, commentId: string) {
  const [row] = await db
    .select({ id: recordCommentTable.id, userId: recordCommentTable.userId })
    .from(recordCommentTable)
    .where(and(eq(recordCommentTable.id, commentId), recordWhere(ref)))
    .limit(1);
  return row ?? null;
}

export async function editRecordComment(
  ref: RecordRef,
  commentId: string,
  content: string,
) {
  await db
    .update(recordCommentTable)
    .set({ content, editedAt: new Date() })
    .where(and(eq(recordCommentTable.id, commentId), recordWhere(ref)));
}

export async function deleteRecordComment(ref: RecordRef, commentId: string) {
  const deleted = await db
    .delete(recordCommentTable)
    .where(and(eq(recordCommentTable.id, commentId), recordWhere(ref)))
    .returning({ id: recordCommentTable.id });
  return deleted.length > 0;
}
