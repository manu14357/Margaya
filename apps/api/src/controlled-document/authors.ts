import { and, eq, gte, or, sql } from "drizzle-orm";
import type db from "../database";
import {
  type controlledDocumentRevisionTable,
  pageVersionTable,
  recordAttachmentTable,
  recordEventTable,
} from "../database/schema";
import { CONTROLLED_DOCUMENT_RECORD_TYPE } from "./types";

// Who may not approve a revision: everyone who had a hand in it.

type Reader = Pick<typeof db, "select">;
type Revision = Pick<
  typeof controlledDocumentRevisionTable.$inferSelect,
  | "id"
  | "workspaceId"
  | "documentId"
  | "createdBy"
  | "submittedBy"
  | "createdAt"
  | "bodyPageId"
  | "bodyFileId"
>;

/** The history row of a change to a draft; `changes` names the revision. */
export const REVISION_UPDATED = "revision_updated";

/**
 * Whether the person started the revision, sent it for review or changed
 * what it says since it was started: the draft itself or the document's
 * title (the history rows), the page that is its text (its versions), or the
 * file that is its text (who uploaded it).
 */
export async function wroteRevision(
  reader: Reader,
  revision: Revision,
  userId: string,
): Promise<boolean> {
  if (revision.createdBy === userId || revision.submittedBy === userId) {
    return true;
  }
  const [change] = await reader
    .select({ id: recordEventTable.id })
    .from(recordEventTable)
    .where(
      and(
        eq(recordEventTable.workspaceId, revision.workspaceId),
        eq(recordEventTable.recordType, CONTROLLED_DOCUMENT_RECORD_TYPE),
        eq(recordEventTable.recordId, revision.documentId),
        eq(recordEventTable.actorId, userId),
        or(
          and(
            eq(recordEventTable.action, REVISION_UPDATED),
            sql`${recordEventTable.changes} ->> 'revisionId' = ${revision.id}`,
          ),
          and(
            eq(recordEventTable.action, "updated"),
            sql`${recordEventTable.changes} -> 'title' is not null`,
            gte(recordEventTable.createdAt, revision.createdAt),
          ),
        ),
      ),
    )
    .limit(1);
  if (change) return true;
  if (revision.bodyPageId) {
    const [version] = await reader
      .select({ id: pageVersionTable.id })
      .from(pageVersionTable)
      .where(
        and(
          eq(pageVersionTable.pageId, revision.bodyPageId),
          gte(pageVersionTable.lastSavedAt, revision.createdAt),
          or(
            eq(pageVersionTable.ownerId, userId),
            sql`${pageVersionTable.contributorIds} @> ${JSON.stringify([userId])}::jsonb`,
          ),
        ),
      )
      .limit(1);
    return Boolean(version);
  }
  if (!revision.bodyFileId) return false;
  const [file] = await reader
    .select({ id: recordAttachmentTable.id })
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.id, revision.bodyFileId),
        eq(recordAttachmentTable.createdBy, userId),
        gte(recordAttachmentTable.createdAt, revision.createdAt),
      ),
    )
    .limit(1);
  return Boolean(file);
}
