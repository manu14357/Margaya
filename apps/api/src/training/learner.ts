import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  memberProfileTable,
  memberSkillTable,
  trainingAssignmentTable,
  trainingAttemptTable,
  trainingCompletionTable,
  trainingCourseTable,
  trainingQuestionTable,
} from "../database/schema";
import { assertPerson } from "../people/members";
import { workspaceToday } from "../utils/timezone";
import {
  announceCompletion,
  isInRoster,
  loadAssignment,
  writeCompletion,
} from "./assignments";
import {
  type Caller,
  coursePages,
  courseQuestions,
  loadCourse,
} from "./courses";
import {
  type Answers,
  assignmentState,
  attemptsLeft,
  gradeQuiz,
} from "./grading";
import { ASSIGNMENT_NOT_FOUND, DUE_SOON_DAYS } from "./types";

// My training: what a person was asked to take, the course to read, and
// the quiz. Everyone reaches their own; nobody needs a role for it. The
// right answers never leave the server, and a person sees only their own
// result.

/** SQL: assignments that name me, my department or a skill I hold. */
function mineSql(workspaceId: string, userId: string) {
  return and(
    eq(trainingAssignmentTable.workspaceId, workspaceId),
    or(
      eq(trainingAssignmentTable.userId, userId),
      inArray(
        trainingAssignmentTable.departmentId,
        db
          .select({ id: memberProfileTable.departmentId })
          .from(memberProfileTable)
          .where(
            and(
              eq(memberProfileTable.workspaceId, workspaceId),
              eq(memberProfileTable.userId, userId),
            ),
          ),
      ),
      inArray(
        trainingAssignmentTable.skillId,
        db
          .select({ id: memberSkillTable.skillId })
          .from(memberSkillTable)
          .where(
            and(
              eq(memberSkillTable.workspaceId, workspaceId),
              eq(memberSkillTable.userId, userId),
            ),
          ),
      ),
    ),
  );
}

export async function myTraining(caller: Caller) {
  const { workspaceId, userId } = caller;
  await assertPerson(db, workspaceId, userId);
  const rows = await db
    .select({
      assignmentId: trainingAssignmentTable.id,
      courseId: trainingCourseTable.id,
      title: trainingCourseTable.title,
      description: trainingCourseTable.description,
      status: trainingCourseTable.status,
      pageIds: trainingCourseTable.pageIds,
      estimatedMinutes: trainingCourseTable.estimatedMinutes,
      maxAttempts: trainingCourseTable.maxAttempts,
      dueOn: trainingAssignmentTable.dueOn,
      note: trainingAssignmentTable.note,
      completionId: trainingCompletionTable.id,
      completedOn: trainingCompletionTable.completedOn,
      score: trainingCompletionTable.score,
      questions: sql<number>`(select count(*)::int from ${trainingQuestionTable} where ${trainingQuestionTable.courseId} = ${trainingCourseTable.id})`,
      attempts: sql<number>`(select count(*)::int from ${trainingAttemptTable} where ${trainingAttemptTable.assignmentId} = ${trainingAssignmentTable.id} and ${trainingAttemptTable.userId} = ${userId})`,
    })
    .from(trainingAssignmentTable)
    .innerJoin(
      trainingCourseTable,
      eq(trainingCourseTable.id, trainingAssignmentTable.courseId),
    )
    .leftJoin(
      trainingCompletionTable,
      and(
        eq(trainingCompletionTable.assignmentId, trainingAssignmentTable.id),
        eq(trainingCompletionTable.userId, userId),
      ),
    )
    .where(
      and(
        mineSql(workspaceId, userId),
        // Archived courses stay only where the person finished them.
        sql`(${trainingCourseTable.status} = 'active' or ${trainingCompletionTable.id} is not null)`,
      ),
    )
    .orderBy(
      sql`${trainingAssignmentTable.dueOn} asc nulls last`,
      asc(trainingCourseTable.title),
    );
  const today = await workspaceToday(workspaceId);
  return rows.map(({ pageIds, ...row }) => ({
    ...row,
    pages: pageIds.length,
    state: assignmentState({
      dueOn: row.dueOn,
      completedOn: row.completedOn,
      today,
      dueSoonDays: DUE_SOON_DAYS,
    }),
    attemptsLeft: attemptsLeft(row.maxAttempts, row.attempts),
  }));
}

/** 404 unless the assignment is mine now and its course can be taken. */
async function myAssignment(caller: Caller, assignmentId: string) {
  const { workspaceId, userId } = caller;
  const person = await assertPerson(db, workspaceId, userId);
  const assignment = await loadAssignment(db, workspaceId, assignmentId);
  const [completion] = await db
    .select()
    .from(trainingCompletionTable)
    .where(
      and(
        eq(trainingCompletionTable.assignmentId, assignmentId),
        eq(trainingCompletionTable.userId, userId),
      ),
    )
    .limit(1);
  if (!completion && !(await isInRoster(db, workspaceId, assignment, userId))) {
    throw new HTTPException(404, { message: ASSIGNMENT_NOT_FOUND });
  }
  const course = await loadCourse(db, workspaceId, assignment.courseId);
  if (course.status !== "active" && !completion) {
    throw new HTTPException(404, { message: ASSIGNMENT_NOT_FOUND });
  }
  return { person, assignment, course, completion: completion ?? null };
}

async function triesUsed(assignmentId: string, userId: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(trainingAttemptTable)
    .where(
      and(
        eq(trainingAttemptTable.assignmentId, assignmentId),
        eq(trainingAttemptTable.userId, userId),
      ),
    );
  return row?.n ?? 0;
}

/** The course to take: its pages with their text and the quiz, no key. */
export async function openMyCourse(caller: Caller, assignmentId: string) {
  const { assignment, course, completion } = await myAssignment(
    caller,
    assignmentId,
  );
  const used = await triesUsed(assignmentId, caller.userId);
  const today = await workspaceToday(caller.workspaceId);
  return {
    assignmentId,
    courseId: course.id,
    title: course.title,
    description: course.description,
    estimatedMinutes: course.estimatedMinutes,
    passMark: course.passMark,
    maxAttempts: course.maxAttempts,
    attempts: used,
    attemptsLeft: attemptsLeft(course.maxAttempts, used),
    dueOn: assignment.dueOn,
    note: assignment.note,
    state: assignmentState({
      dueOn: assignment.dueOn,
      completedOn: completion?.completedOn ?? null,
      today,
      dueSoonDays: DUE_SOON_DAYS,
    }),
    completedOn: completion?.completedOn ?? null,
    score: completion?.score ?? null,
    pages: await coursePages(db, caller, course.pageIds, true),
    questions: await courseQuestions(db, course.id, false),
  };
}

/**
 * Grades one try on the server. A pass completes the assignment (and gives
 * the course's skill); a fail leaves the person to try again while tries
 * are left. Two tries sent at once are taken one after the other.
 */
export async function submitAttempt(
  caller: Caller,
  assignmentId: string,
  answers: Answers,
) {
  const { workspaceId, userId } = caller;
  const { person } = await myAssignment(caller, assignmentId);
  const today = await workspaceToday(workspaceId);
  const outcome = await db.transaction(async (tx) => {
    const assignment = await loadAssignment(tx, workspaceId, assignmentId);
    const course = await loadCourse(tx, workspaceId, assignment.courseId, {
      lock: true,
    });
    if (course.status !== "active") {
      throw new HTTPException(409, { message: "This course is not open now" });
    }
    const [done] = await tx
      .select({ id: trainingCompletionTable.id })
      .from(trainingCompletionTable)
      .where(
        and(
          eq(trainingCompletionTable.assignmentId, assignmentId),
          eq(trainingCompletionTable.userId, userId),
        ),
      )
      .limit(1);
    if (done)
      throw new HTTPException(409, {
        message: "You already finished this course",
      });
    const questions = await tx
      .select({
        id: trainingQuestionTable.id,
        kind: trainingQuestionTable.kind,
        options: trainingQuestionTable.options,
        correct: trainingQuestionTable.correct,
      })
      .from(trainingQuestionTable)
      .where(eq(trainingQuestionTable.courseId, course.id));
    if (questions.length === 0) {
      throw new HTTPException(409, {
        message: "This course has no quiz. Mark it as read instead.",
      });
    }
    const [used] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(trainingAttemptTable)
      .where(
        and(
          eq(trainingAttemptTable.assignmentId, assignmentId),
          eq(trainingAttemptTable.userId, userId),
        ),
      );
    const tries = used?.n ?? 0;
    if (attemptsLeft(course.maxAttempts, tries) === 0) {
      throw new HTTPException(409, {
        message: "No tries left. Ask whoever assigned the course.",
      });
    }
    const known = new Set(questions.map((q) => q.id));
    const kept = Object.fromEntries(
      Object.entries(answers)
        .filter(([id]) => known.has(id))
        .map(([id, picked]) => [id, [...new Set(picked)].slice(0, 20)]),
    );
    const grade = gradeQuiz(questions, kept);
    const passed = grade.score >= course.passMark;
    await tx.insert(trainingAttemptTable).values({
      workspaceId,
      courseId: course.id,
      assignmentId,
      userId,
      answers: kept,
      score: grade.score,
      passed,
    });
    const completion = passed
      ? await writeCompletion(tx, {
          caller,
          course,
          assignment,
          person,
          method: "quiz",
          score: grade.score,
          completedOn: today,
          today,
        })
      : null;
    return {
      passed,
      grade,
      passMark: course.passMark,
      left: attemptsLeft(course.maxAttempts, tries + 1),
      completion,
    };
  });
  if (outcome.completion) await announceCompletion(caller, outcome.completion);
  return {
    passed: outcome.passed,
    score: outcome.grade.score,
    right: outcome.grade.right,
    total: outcome.grade.total,
    passMark: outcome.passMark,
    attemptsLeft: outcome.left,
  };
}

/** A course without a quiz is done once the person says they read it. */
export async function markRead(caller: Caller, assignmentId: string) {
  const { workspaceId } = caller;
  const { person } = await myAssignment(caller, assignmentId);
  const today = await workspaceToday(workspaceId);
  const done = await db.transaction(async (tx) => {
    const assignment = await loadAssignment(tx, workspaceId, assignmentId);
    const course = await loadCourse(tx, workspaceId, assignment.courseId, {
      lock: true,
    });
    if (course.status !== "active") {
      throw new HTTPException(409, { message: "This course is not open now" });
    }
    const [question] = await tx
      .select({ id: trainingQuestionTable.id })
      .from(trainingQuestionTable)
      .where(eq(trainingQuestionTable.courseId, course.id))
      .limit(1);
    if (question) {
      throw new HTTPException(409, {
        message: "Pass the quiz to finish this course",
      });
    }
    return writeCompletion(tx, {
      caller,
      course,
      assignment,
      person,
      method: "read",
      score: null,
      completedOn: today,
      today,
    });
  });
  await announceCompletion(caller, done);
  return { completedOn: done.completion.completedOn };
}
