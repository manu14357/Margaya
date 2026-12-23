import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  pageTable,
  projectTable,
  skillTable,
  type TrainingCourseStatus,
  type TrainingQuestionKind,
  trainingAssignmentTable,
  trainingCompletionTable,
  trainingCourseTable,
  trainingQuestionTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { assertPerson } from "../people/members";
import { hiddenFromUserAndKey, notHiddenProject } from "../project/visibility";
import { escapeLikePattern } from "../search/like-pattern";
import {
  bad,
  cleanLine,
  cleanNotes,
  isUniqueViolation,
} from "../supplier/clean";
import { questionProblem } from "./grading";
import { publishTrainingChange } from "./platform";
import { controlledCopies } from "./revisions";
import {
  COURSE_NOT_FOUND,
  MAX_COURSES,
  MAX_DESCRIPTION,
  MAX_OPTION_TEXT,
  MAX_OPTIONS,
  MAX_PAGES,
  MAX_PROMPT,
  MAX_QUESTIONS,
  MAX_TITLE,
  TRAINING_EVENTS,
} from "./types";

// Courses: the pages to read, the quiz and what passing grants. Authors
// need training:create / update / delete; the right answers are shown only
// to people who may change the quiz.

export type Caller = { workspaceId: string; userId: string };
export type CourseRow = typeof trainingCourseTable.$inferSelect;

export type CourseInput = {
  title?: string;
  description?: string | null;
  pageIds?: string[];
  passMark?: number;
  maxAttempts?: number | null;
  grantSkillId?: string | null;
  skillValidDays?: number | null;
  estimatedMinutes?: number | null;
  retrainOnRevision?: boolean;
  ownerId?: string | null;
};

export type QuestionInput = {
  id?: string;
  kind: TrainingQuestionKind;
  prompt: string;
  options: { id: string; text: string }[];
  correct: string[];
};

const TITLE_TAKEN = "Another course already has this title";

export async function loadCourse(
  executor: Executor,
  workspaceId: string,
  courseId: string,
  options: { lock?: boolean } = {},
): Promise<CourseRow> {
  const query = executor
    .select()
    .from(trainingCourseTable)
    .where(
      and(
        eq(trainingCourseTable.workspaceId, workspaceId),
        eq(trainingCourseTable.id, courseId),
      ),
    )
    .limit(1);
  const [row] = options.lock ? await query.for("update") : await query;
  if (!row) throw new HTTPException(404, { message: COURSE_NOT_FOUND });
  return row;
}

const countOf = (
  table: typeof trainingQuestionTable | typeof trainingAssignmentTable,
) =>
  sql<number>`(select count(*)::int from ${table} where ${table.courseId} = ${trainingCourseTable.id})`;

export async function listCourses(
  workspaceId: string,
  query: { status?: TrainingCourseStatus; q?: string },
) {
  const filters: (SQL | undefined)[] = [
    eq(trainingCourseTable.workspaceId, workspaceId),
    query.status ? eq(trainingCourseTable.status, query.status) : undefined,
    query.q
      ? ilike(trainingCourseTable.title, `%${escapeLikePattern(query.q)}%`)
      : undefined,
  ];
  const rows = await db
    .select({
      id: trainingCourseTable.id,
      title: trainingCourseTable.title,
      description: trainingCourseTable.description,
      status: trainingCourseTable.status,
      pageIds: trainingCourseTable.pageIds,
      passMark: trainingCourseTable.passMark,
      estimatedMinutes: trainingCourseTable.estimatedMinutes,
      grantSkillId: trainingCourseTable.grantSkillId,
      grantSkillName: skillTable.name,
      questions: countOf(trainingQuestionTable),
      assignments: countOf(trainingAssignmentTable),
      updatedAt: trainingCourseTable.updatedAt,
    })
    .from(trainingCourseTable)
    .leftJoin(skillTable, eq(skillTable.id, trainingCourseTable.grantSkillId))
    .where(and(...filters))
    .orderBy(asc(sql`lower(${trainingCourseTable.title})`))
    .limit(MAX_COURSES);
  return rows.map(({ pageIds, ...row }) => ({ ...row, pages: pageIds.length }));
}

/**
 * Pages a course names, in its order, as `caller` may read them now. Access
 * is checked on every read: a page that was deleted or made private since it
 * was added, or whose project the caller can't see, is missing, without its
 * title. A course never opens a page its project keeps closed.
 */
export async function coursePages(
  executor: Executor,
  caller: Caller,
  pageIds: readonly string[],
  withContent: boolean,
) {
  if (pageIds.length === 0) return [];
  const hidden = await hiddenFromUserAndKey(caller.userId, caller.workspaceId);
  const rows = await executor
    .select({
      id: pageTable.id,
      title: pageTable.title,
      markdown: pageTable.contentMarkdown,
      visibility: projectTable.visibility,
    })
    .from(pageTable)
    .leftJoin(projectTable, eq(projectTable.id, pageTable.projectId))
    .where(
      and(
        eq(pageTable.workspaceId, caller.workspaceId),
        inArray(pageTable.id, [...pageIds]),
        eq(pageTable.access, "public"),
        isNull(pageTable.deletedAt),
        isNull(projectTable.deletedAt),
        notHiddenProject(pageTable.projectId, hidden, { nullable: true }),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  // Only pages the caller may read get their approved copy.
  const copies = await controlledCopies(executor, caller.workspaceId, [
    ...byId.keys(),
  ]);
  return pageIds.map((id) => {
    const page = byId.get(id);
    const copy = page ? copies.get(id) : undefined;
    return {
      id,
      title: copy?.title ?? page?.title ?? null,
      missing: !page,
      restricted: page?.visibility === "restricted",
      controlled: copy
        ? {
            documentId: copy.documentId,
            number: copy.number,
            revision: copy.revision,
          }
        : null,
      ...(withContent
        ? { markdown: copy?.markdown ?? page?.markdown ?? "" }
        : {}),
    };
  });
}

export async function courseQuestions(
  executor: Executor,
  courseId: string,
  withKey: boolean,
) {
  const rows = await executor
    .select()
    .from(trainingQuestionTable)
    .where(eq(trainingQuestionTable.courseId, courseId))
    .orderBy(
      asc(trainingQuestionTable.position),
      asc(trainingQuestionTable.id),
    );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    prompt: row.prompt,
    options: row.options,
    correct: withKey ? row.correct : null,
  }));
}

export async function courseDetail(
  caller: Caller,
  courseId: string,
  withKey: boolean,
) {
  const { workspaceId } = caller;
  const course = await loadCourse(db, workspaceId, courseId);
  const [skill] = course.grantSkillId
    ? await db
        .select({ name: skillTable.name, validDays: skillTable.validDays })
        .from(skillTable)
        .where(eq(skillTable.id, course.grantSkillId))
        .limit(1)
    : [];
  const [owner] = course.ownerId
    ? await db
        .select({ name: userTable.name })
        .from(userTable)
        .where(eq(userTable.id, course.ownerId))
        .limit(1)
    : [];
  const [counts] = await db
    .select({
      assignments: sql<number>`count(*)::int`,
    })
    .from(trainingAssignmentTable)
    .where(eq(trainingAssignmentTable.courseId, courseId));
  return {
    id: course.id,
    title: course.title,
    description: course.description,
    status: course.status,
    passMark: course.passMark,
    maxAttempts: course.maxAttempts,
    grantSkillId: course.grantSkillId,
    grantSkillName: skill?.name ?? null,
    skillValidDays: course.skillValidDays,
    skillOwnValidDays: skill?.validDays ?? null,
    estimatedMinutes: course.estimatedMinutes,
    retrainOnRevision: course.retrainOnRevision,
    ownerId: course.ownerId,
    ownerName: owner?.name ?? null,
    assignments: counts?.assignments ?? 0,
    pages: await coursePages(db, caller, course.pageIds, false),
    questions: await courseQuestions(db, course.id, withKey),
    createdAt: course.createdAt,
    updatedAt: course.updatedAt,
  };
}

/**
 * Pages an author may put in a course: shared pages of projects they see.
 * Pages already in it (`kept`) stay allowed, so a page that was closed since
 * never blocks a change to the rest; readers get it as missing.
 */
async function checkPages(
  caller: Caller,
  pageIds: readonly string[],
  kept: readonly string[],
) {
  const ids = [...new Set(pageIds)];
  if (ids.length !== pageIds.length) bad("pageIds: a page is named twice");
  if (ids.length > MAX_PAGES) bad(`pageIds: at most ${MAX_PAGES} pages`);
  const added = ids.filter((id) => !kept.includes(id));
  if (added.length === 0) return;
  const rows = await db
    .select({
      id: pageTable.id,
      access: pageTable.access,
      projectId: pageTable.projectId,
    })
    .from(pageTable)
    .where(
      and(
        eq(pageTable.workspaceId, caller.workspaceId),
        inArray(pageTable.id, added),
        isNull(pageTable.deletedAt),
      ),
    );
  if (rows.length !== added.length) {
    throw new HTTPException(404, { message: "A page was not found" });
  }
  const hidden = await hiddenFromUserAndKey(caller.userId, caller.workspaceId);
  for (const row of rows) {
    if (row.projectId && hidden.includes(row.projectId)) {
      throw new HTTPException(404, { message: "A page was not found" });
    }
    if (row.access !== "public") {
      bad("pageIds: a private page can't be part of a course");
    }
  }
}

async function checkSkill(workspaceId: string, skillId: string) {
  const [skill] = await db
    .select({ id: skillTable.id })
    .from(skillTable)
    .where(
      and(eq(skillTable.workspaceId, workspaceId), eq(skillTable.id, skillId)),
    )
    .limit(1);
  if (!skill) throw new HTTPException(404, { message: "Skill not found" });
}

async function values(
  caller: Caller,
  input: CourseInput,
  keptPages: readonly string[] = [],
) {
  const out: Partial<typeof trainingCourseTable.$inferInsert> = {};
  if (input.title !== undefined) {
    const title = cleanLine(input.title, "title", MAX_TITLE);
    if (!title) bad("title: required");
    out.title = title;
  }
  if (input.description !== undefined) {
    out.description = cleanNotes(
      input.description,
      "description",
      MAX_DESCRIPTION,
    );
  }
  if (input.pageIds !== undefined) {
    await checkPages(caller, input.pageIds, keptPages);
    out.pageIds = input.pageIds;
  }
  if (input.passMark !== undefined) out.passMark = input.passMark;
  if (input.maxAttempts !== undefined) out.maxAttempts = input.maxAttempts;
  if (input.grantSkillId !== undefined) {
    if (input.grantSkillId)
      await checkSkill(caller.workspaceId, input.grantSkillId);
    out.grantSkillId = input.grantSkillId;
  }
  if (input.skillValidDays !== undefined)
    out.skillValidDays = input.skillValidDays;
  if (input.estimatedMinutes !== undefined) {
    out.estimatedMinutes = input.estimatedMinutes;
  }
  if (input.retrainOnRevision !== undefined) {
    out.retrainOnRevision = input.retrainOnRevision;
  }
  if (input.ownerId !== undefined) {
    if (input.ownerId)
      await assertPerson(db, caller.workspaceId, input.ownerId);
    out.ownerId = input.ownerId;
  }
  return out;
}

function rethrow(error: unknown): never {
  if (isUniqueViolation(error, "training_course_workspace_title_unique")) {
    throw new HTTPException(409, { message: TITLE_TAKEN });
  }
  throw error;
}

async function announce(
  caller: Caller,
  event: (typeof TRAINING_EVENTS)[keyof typeof TRAINING_EVENTS],
  course: { id: string; title: string; status: string },
  extra: Record<string, unknown> = {},
) {
  await publishTrainingChange({
    workspaceId: caller.workspaceId,
    recordType: "course",
    recordId: course.id,
  });
  await publishEvent(event, {
    ...caller,
    courseId: course.id,
    title: course.title,
    status: course.status,
    ...extra,
  });
}

export async function createCourse(caller: Caller, input: CourseInput) {
  if (!input.title) bad("title: required");
  const set = await values(caller, input);
  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(trainingCourseTable)
    .where(eq(trainingCourseTable.workspaceId, caller.workspaceId));
  if ((count?.n ?? 0) >= MAX_COURSES) {
    throw new HTTPException(409, { message: `At most ${MAX_COURSES} courses` });
  }
  const row = await db
    .insert(trainingCourseTable)
    .values({
      ...set,
      title: set.title as string,
      workspaceId: caller.workspaceId,
      ownerId: set.ownerId ?? caller.userId,
      createdBy: caller.userId,
    })
    .returning()
    .then(([created]) => created)
    .catch(rethrow);
  if (!row) throw new Error("The course was not saved");
  await announce(caller, TRAINING_EVENTS.courseCreated, row);
  return row;
}

export async function updateCourse(
  caller: Caller,
  courseId: string,
  input: CourseInput,
) {
  const current = await loadCourse(db, caller.workspaceId, courseId);
  const set = await values(caller, input, current.pageIds);
  const changed = Object.keys(set);
  const row = await db
    .transaction(async (tx) => {
      const before = await loadCourse(tx, caller.workspaceId, courseId, {
        lock: true,
      });
      if (before.status === "archived") {
        throw new HTTPException(409, {
          message: "This course is archived. Bring it back to change it.",
        });
      }
      if (changed.length === 0) return before;
      const [after] = await tx
        .update(trainingCourseTable)
        .set(set)
        .where(eq(trainingCourseTable.id, courseId))
        .returning();
      return after ?? before;
    })
    .catch(rethrow);
  if (changed.length > 0) {
    await announce(caller, TRAINING_EVENTS.courseUpdated, row, { changed });
  }
  return row;
}

/** Draft → active → archived, and back; a draft has no assignments. */
export async function setCourseStatus(
  caller: Caller,
  courseId: string,
  status: TrainingCourseStatus,
) {
  const result = await db.transaction(async (tx) => {
    const before = await loadCourse(tx, caller.workspaceId, courseId, {
      lock: true,
    });
    if (before.status === status) return { row: before, from: status };
    if (status === "active") {
      const [questions] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(trainingQuestionTable)
        .where(eq(trainingQuestionTable.courseId, courseId));
      if (before.pageIds.length === 0 && (questions?.n ?? 0) === 0) {
        throw new HTTPException(422, {
          message: "Add a page or a question before you publish the course",
        });
      }
    }
    if (status === "draft") {
      const [assigned] = await tx
        .select({ id: trainingAssignmentTable.id })
        .from(trainingAssignmentTable)
        .where(eq(trainingAssignmentTable.courseId, courseId))
        .limit(1);
      if (assigned) {
        throw new HTTPException(409, {
          message:
            "People are assigned to this course, so it can't go back to draft",
        });
      }
    }
    const [row] = await tx
      .update(trainingCourseTable)
      .set({ status })
      .where(eq(trainingCourseTable.id, courseId))
      .returning();
    return { row: row ?? before, from: before.status };
  });
  if (result.from !== status) {
    await announce(caller, TRAINING_EVENTS.courseStatusChanged, result.row, {
      from: result.from,
      to: status,
    });
  }
  return result.row;
}

/** Only a course nobody was assigned to or finished; others are archived. */
export async function deleteCourse(caller: Caller, courseId: string) {
  const course = await db.transaction(async (tx) => {
    const row = await loadCourse(tx, caller.workspaceId, courseId, {
      lock: true,
    });
    const [used] = await tx
      .select({ id: trainingCompletionTable.id })
      .from(trainingCompletionTable)
      .where(eq(trainingCompletionTable.courseId, courseId))
      .limit(1);
    const [assigned] = await tx
      .select({ id: trainingAssignmentTable.id })
      .from(trainingAssignmentTable)
      .where(eq(trainingAssignmentTable.courseId, courseId))
      .limit(1);
    if (used || assigned) {
      throw new HTTPException(409, {
        message:
          "This course has assignments or completions. Archive it instead.",
      });
    }
    await tx
      .delete(trainingCourseTable)
      .where(eq(trainingCourseTable.id, courseId));
    return row;
  });
  await announce(caller, TRAINING_EVENTS.courseDeleted, course);
  return { deleted: true as const };
}

const OPTION_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Replaces the whole quiz; questions keep the ids sent back. */
export async function saveQuestions(
  caller: Caller,
  courseId: string,
  questions: QuestionInput[],
) {
  if (questions.length > MAX_QUESTIONS) {
    bad(`questions: at most ${MAX_QUESTIONS}`);
  }
  const cleaned = questions.map((question, index) => {
    const prompt = cleanNotes(question.prompt, "prompt", MAX_PROMPT);
    if (!prompt) bad(`questions.${index}.prompt: required`);
    if (question.options.length > MAX_OPTIONS) {
      bad(`questions.${index}.options: at most ${MAX_OPTIONS}`);
    }
    const options = question.options.map((option) => {
      if (!OPTION_ID.test(option.id))
        bad(`questions.${index}: a bad option id`);
      return {
        id: option.id,
        text: cleanLine(option.text, "option", MAX_OPTION_TEXT) ?? "",
      };
    });
    const problem = questionProblem({
      kind: question.kind,
      options,
      correct: question.correct,
    });
    if (problem) bad(`questions.${index}: ${problem}`);
    return { ...question, prompt, options, position: index };
  });
  const course = await db.transaction(async (tx) => {
    const row = await loadCourse(tx, caller.workspaceId, courseId, {
      lock: true,
    });
    if (row.status === "archived") {
      throw new HTTPException(409, {
        message: "This course is archived. Bring it back to change it.",
      });
    }
    const existing = await tx
      .select({ id: trainingQuestionTable.id })
      .from(trainingQuestionTable)
      .where(eq(trainingQuestionTable.courseId, courseId));
    const known = new Set(existing.map((one) => one.id));
    const kept = new Set<string>();
    for (const question of cleaned) {
      const fields = {
        kind: question.kind,
        prompt: question.prompt,
        options: question.options,
        correct: question.correct,
        position: question.position,
      };
      if (question.id && known.has(question.id) && !kept.has(question.id)) {
        kept.add(question.id);
        await tx
          .update(trainingQuestionTable)
          .set(fields)
          .where(eq(trainingQuestionTable.id, question.id));
      } else {
        await tx.insert(trainingQuestionTable).values({
          ...fields,
          workspaceId: caller.workspaceId,
          courseId,
        });
      }
    }
    const gone = [...known].filter((id) => !kept.has(id));
    if (gone.length > 0) {
      await tx
        .delete(trainingQuestionTable)
        .where(inArray(trainingQuestionTable.id, gone));
    }
    await tx
      .update(trainingCourseTable)
      .set({ updatedAt: new Date() })
      .where(eq(trainingCourseTable.id, courseId));
    return row;
  });
  await announce(caller, TRAINING_EVENTS.courseUpdated, course, {
    changed: ["questions"],
  });
  return courseQuestions(db, courseId, true);
}
