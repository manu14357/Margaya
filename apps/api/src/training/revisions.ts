import { and, eq, inArray, lt, max, sql } from "drizzle-orm";
import db from "../database";
import {
  controlledDocumentRevisionTable,
  controlledDocumentTable,
  trainingAssignmentTable,
  trainingCompletionTable,
  trainingCourseTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { isPersonSql } from "../people/members";
import { tellNewAssignments } from "./notices";
import { isTrainingAppOn, publishTrainingChange } from "./platform";
import { TRAINING_EVENTS } from "./types";

// Courses and controlled documents. A course page that is the text of a
// controlled document reads as the approved copy in force, not the live
// page. When a new revision takes effect, courses that read it (and ask for
// it, retrain_on_revision) assign themselves again to everyone who
// completed them before: one new person assignment each, due in
// RETRAIN_DAYS.

const RETRAIN_DAYS = 30;

export type ControlledCopy = {
  documentId: string;
  number: string;
  revision: number;
  title: string | null;
  markdown: string | null;
};

/** The approved copy in force of each page that is a document's text. */
export async function controlledCopies(
  executor: Executor,
  workspaceId: string,
  pageIds: readonly string[],
): Promise<Map<string, ControlledCopy>> {
  if (pageIds.length === 0) return new Map();
  const rows = await executor
    .select({
      pageId: controlledDocumentRevisionTable.bodyPageId,
      documentId: controlledDocumentTable.id,
      number: controlledDocumentTable.number,
      revision: controlledDocumentRevisionTable.revision,
      title: controlledDocumentRevisionTable.bodyTitle,
      markdown: controlledDocumentRevisionTable.bodyMarkdown,
    })
    .from(controlledDocumentRevisionTable)
    .innerJoin(
      controlledDocumentTable,
      eq(
        controlledDocumentTable.id,
        controlledDocumentRevisionTable.documentId,
      ),
    )
    .where(
      and(
        eq(controlledDocumentRevisionTable.workspaceId, workspaceId),
        eq(controlledDocumentRevisionTable.status, "effective"),
        inArray(controlledDocumentRevisionTable.bodyPageId, [...pageIds]),
      ),
    );
  const out = new Map<string, ControlledCopy>();
  for (const { pageId, ...copy } of rows) {
    if (pageId && !out.has(pageId)) out.set(pageId, copy);
  }
  return out;
}

/**
 * Of the people who finished a course before a revision, those not asked to
 * take it again yet: nobody who finished it again since the revision, or
 * who still has a person assignment of it newer than their last finish. So
 * the same revision handled twice, or two revisions in a row before people
 * caught up, add no second assignment.
 */
async function notAskedYet(
  courseId: string,
  userIds: string[],
  since: Date,
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const [finished, assigned] = await Promise.all([
    db
      .select({
        userId: trainingCompletionTable.userId,
        at: max(trainingCompletionTable.createdAt),
      })
      .from(trainingCompletionTable)
      .where(
        and(
          eq(trainingCompletionTable.courseId, courseId),
          inArray(trainingCompletionTable.userId, userIds),
        ),
      )
      .groupBy(trainingCompletionTable.userId),
    db
      .select({
        userId: trainingAssignmentTable.userId,
        at: max(trainingAssignmentTable.createdAt),
      })
      .from(trainingAssignmentTable)
      .where(
        and(
          eq(trainingAssignmentTable.courseId, courseId),
          eq(trainingAssignmentTable.targetKind, "person"),
          inArray(trainingAssignmentTable.userId, userIds),
        ),
      )
      .groupBy(trainingAssignmentTable.userId),
  ]);
  const lastFinish = new Map(finished.map((row) => [row.userId, row.at]));
  const lastAsked = new Map(assigned.map((row) => [row.userId, row.at]));
  return userIds.filter((userId) => {
    const finish = lastFinish.get(userId);
    if (!finish) return false;
    if (finish >= since) return false;
    const asked = lastAsked.get(userId);
    return !asked || asked <= finish;
  });
}

/**
 * After a revision took effect: courses that read its page assign everyone
 * who completed them again. The first revision changes nothing. Returns
 * how many assignments were made.
 */
export async function retrainForRevision(event: {
  workspaceId: string;
  userId: string | null;
  revisionId?: string | null;
}): Promise<number> {
  if (!event.revisionId) return 0;
  if (!(await isTrainingAppOn(event.workspaceId))) return 0;
  const [revision] = await db
    .select({
      documentId: controlledDocumentRevisionTable.documentId,
      revision: controlledDocumentRevisionTable.revision,
      pageId: controlledDocumentRevisionTable.bodyPageId,
      effectiveAt: controlledDocumentRevisionTable.effectiveAt,
      number: controlledDocumentTable.number,
    })
    .from(controlledDocumentRevisionTable)
    .innerJoin(
      controlledDocumentTable,
      eq(
        controlledDocumentTable.id,
        controlledDocumentRevisionTable.documentId,
      ),
    )
    .where(
      and(
        eq(controlledDocumentRevisionTable.id, event.revisionId),
        eq(controlledDocumentRevisionTable.workspaceId, event.workspaceId),
      ),
    )
    .limit(1);
  if (!revision || revision.revision <= 1) return 0;
  // Pages any revision of the document used: the text may have moved.
  const pages = await db
    .selectDistinct({ pageId: controlledDocumentRevisionTable.bodyPageId })
    .from(controlledDocumentRevisionTable)
    .where(eq(controlledDocumentRevisionTable.documentId, revision.documentId));
  const pageIds = pages.flatMap((row) => row.pageId ?? []);
  if (pageIds.length === 0) return 0;
  const courses = await db
    .select({ id: trainingCourseTable.id, title: trainingCourseTable.title })
    .from(trainingCourseTable)
    .where(
      and(
        eq(trainingCourseTable.workspaceId, event.workspaceId),
        eq(trainingCourseTable.status, "active"),
        eq(trainingCourseTable.retrainOnRevision, true),
        sql`${trainingCourseTable.pageIds} ?| array[${sql.join(
          pageIds.map((id) => sql`${id}`),
          sql`, `,
        )}]::text[]`,
      ),
    );
  const since = revision.effectiveAt ?? new Date();
  const due = new Date(since.getTime() + RETRAIN_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const note = `New revision ${revision.revision} of ${revision.number}`;
  const made: string[] = [];
  for (const course of courses) {
    const people = await db
      .selectDistinct({ userId: trainingCompletionTable.userId })
      .from(trainingCompletionTable)
      .innerJoin(userTable, eq(userTable.id, trainingCompletionTable.userId))
      .innerJoin(
        workspaceUserTable,
        and(
          eq(workspaceUserTable.userId, trainingCompletionTable.userId),
          eq(workspaceUserTable.workspaceId, event.workspaceId),
        ),
      )
      .where(
        and(
          eq(trainingCompletionTable.courseId, course.id),
          lt(trainingCompletionTable.createdAt, since),
          isPersonSql,
        ),
      );
    const askAgain = await notAskedYet(
      course.id,
      people.map((person) => person.userId),
      since,
    );
    if (askAgain.length === 0) continue;
    const rows = await db
      .insert(trainingAssignmentTable)
      .values(
        askAgain.map((userId) => ({
          workspaceId: event.workspaceId,
          courseId: course.id,
          targetKind: "person" as const,
          userId,
          dueOn: due,
          note,
          createdBy: event.userId,
        })),
      )
      .returning();
    made.push(...rows.map((row) => row.id));
    for (const row of rows) {
      await publishEvent(TRAINING_EVENTS.assigned, {
        workspaceId: event.workspaceId,
        userId: event.userId,
        assignmentId: row.id,
        courseId: course.id,
        title: course.title,
        targetKind: "person",
        targetId: row.userId,
        dueOn: row.dueOn,
      });
    }
    await publishTrainingChange({
      workspaceId: event.workspaceId,
      recordType: "course",
      recordId: course.id,
    });
  }
  // Told at once, as when somebody assigns it by hand.
  try {
    await tellNewAssignments(event.workspaceId, made);
  } catch (error) {
    // The hourly pass tells them.
    console.error("training: failed to tell about training again", error);
  }
  return made.length;
}
