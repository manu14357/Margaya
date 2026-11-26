import { markdownToJson } from "@margaya/editor-schema";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { pageTable } from "../database/schema";
import { publishEvent } from "../events";
import { buildPageContent } from "../page/content";
import {
  getPageResponse,
  lockPageTree,
  pageEventPayload,
} from "../page/controllers/shared";
import { PAGE_MESSAGES, type PageCaller } from "../page/rules";
import { assertProjectPageRoom, nextPosition } from "../page/tree";

// Daily journals. Pages are project-scoped, so a journal is too: each person
// keeps one entry per day in each project with Pages on. An entry is an
// ordinary page (search, links, comments, versions, sharing) with the
// owner's calendar day in `journal_date`. It starts private, at the top
// level; the web lists entries in the project's Journal, not in the tree.

/** The caller's live (not trashed) entry for the day, if any. */
async function findEntry(
  reader: Pick<typeof db, "select">,
  projectId: string,
  userId: string,
  date: string,
) {
  const [row] = await reader
    .select({ id: pageTable.id })
    .from(pageTable)
    .where(
      and(
        eq(pageTable.projectId, projectId),
        eq(pageTable.ownerId, userId),
        eq(pageTable.journalDate, date),
        isNull(pageTable.deletedAt),
      ),
    )
    .orderBy(asc(pageTable.createdAt), asc(pageTable.id))
    .limit(1);
  return row ?? null;
}

/**
 * The caller's journal entry for `date` in the project, created when there
 * is none yet. Concurrent calls for the same person and day return the same
 * page (an advisory lock per person, project and day).
 */
export async function openJournalDay({
  workspaceId,
  projectId,
  date,
  title,
  caller,
}: {
  workspaceId: string;
  projectId: string;
  date: string;
  title?: string;
  caller: PageCaller;
}) {
  const existing = await findEntry(db, projectId, caller.userId, date);
  if (existing) {
    return { created: false, page: await getPageResponse(existing.id, caller) };
  }
  // page:create, and the workspace is not pending deletion.
  if (!caller.canCreate) {
    throw new HTTPException(403, { message: PAGE_MESSAGES.cannotEdit });
  }

  const content = buildPageContent(markdownToJson(""));
  const result = await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`page_journal:${projectId}:${caller.userId}:${date}`}))`,
    );
    const raced = await findEntry(tx, projectId, caller.userId, date);
    if (raced) return { id: raced.id, created: null };

    await lockPageTree(tx, projectId);
    await assertProjectPageRoom(tx, projectId, 1);
    const now = new Date();
    const [created] = await tx
      .insert(pageTable)
      .values({
        id: createId(),
        workspaceId,
        projectId,
        parentId: null,
        position: await nextPosition(tx, projectId, null),
        title: title?.trim() || date,
        access: "private",
        ownerId: caller.userId,
        journalDate: date,
        ...content,
        contentVersion: 1,
        createdById: caller.userId,
        updatedById: caller.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!created) throw new Error("Failed to create the journal entry");
    return { id: created.id, created };
  });

  if (result.created) {
    await publishEvent("page.created", {
      ...pageEventPayload(result.created, caller.userId),
      parentId: null,
      newlyMentionedUserIds: [],
    });
  }
  return {
    created: Boolean(result.created),
    page: await getPageResponse(result.id, caller),
  };
}
