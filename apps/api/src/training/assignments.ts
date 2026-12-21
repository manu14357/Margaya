import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  departmentTable,
  memberProfileTable,
  memberSkillTable,
  skillTable,
  type TrainingCompletionMethod,
  type TrainingTargetKind,
  trainingAssignmentTable,
  trainingAttemptTable,
  trainingCompletionTable,
  trainingCourseTable,
  trainingNoticeTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { isPersonSql, peopleOf } from "../people/members";
import { isPeopleAppOn } from "../people/platform";
import { PERSON_NOT_FOUND } from "../people/types";
import { announceHolder, removeHolder, writeHolder } from "../skill/holders";
import { bad, cleanNotes } from "../supplier/clean";
import type { Transaction } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { type Caller, type CourseRow, loadCourse } from "./courses";
import { assignmentState, skillExpiry } from "./grading";
import { publishTrainingChange } from "./platform";
import {
  ASSIGNMENT_NOT_FOUND,
  COMPLETION_NOT_FOUND,
  DUE_SOON_DAYS,
  MAX_NOTE,
  MAX_TARGETS,
  TRAINING_EVENTS,
} from "./types";

// Who must take a course. An assignment names a person, a department or
// the holders of a skill; the people behind it are worked out when asked,
// so someone who joins the department later is in. Results and scores are
// for people with training:assign.

export type AssignmentRow = typeof trainingAssignmentTable.$inferSelect;
export type Person = { id: string; name: string; image: string | null };
export type Target = { kind: TrainingTargetKind; id: string };

export function targetOf(row: AssignmentRow): Target {
  const id =
    row.targetKind === "person"
      ? row.userId
      : row.targetKind === "department"
        ? row.departmentId
        : row.skillId;
  return { kind: row.targetKind, id: id ?? "" };
}

export async function loadAssignment(
  executor: Executor,
  workspaceId: string,
  assignmentId: string,
): Promise<AssignmentRow> {
  const [row] = await executor
    .select()
    .from(trainingAssignmentTable)
    .where(
      and(
        eq(trainingAssignmentTable.workspaceId, workspaceId),
        eq(trainingAssignmentTable.id, assignmentId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: ASSIGNMENT_NOT_FOUND });
  return row;
}

/** The people behind each assignment, now, by name. */
export async function rostersOf(
  executor: Executor,
  workspaceId: string,
  assignments: readonly AssignmentRow[],
): Promise<Map<string, Person[]>> {
  const out = new Map<string, Person[]>(assignments.map((a) => [a.id, []]));
  const ids = (kind: TrainingTargetKind) => [
    ...new Set(
      assignments
        .filter((a) => a.targetKind === kind)
        .map((a) => targetOf(a).id),
    ),
  ];
  const personIds = ids("person");
  const departmentIds = ids("department");
  const skillIds = ids("skill");
  const person = {
    id: userTable.id,
    name: userTable.name,
    image: userTable.image,
  };
  const [people, inDepartments, holders] = await Promise.all([
    personIds.length ? peopleOf(executor, workspaceId, personIds) : [],
    departmentIds.length
      ? executor
          .select({ key: memberProfileTable.departmentId, ...person })
          .from(memberProfileTable)
          .innerJoin(
            workspaceUserTable,
            and(
              eq(
                workspaceUserTable.workspaceId,
                memberProfileTable.workspaceId,
              ),
              eq(workspaceUserTable.userId, memberProfileTable.userId),
            ),
          )
          .innerJoin(userTable, eq(userTable.id, memberProfileTable.userId))
          .where(
            and(
              eq(memberProfileTable.workspaceId, workspaceId),
              inArray(memberProfileTable.departmentId, departmentIds),
              isPersonSql,
            ),
          )
      : [],
    skillIds.length
      ? executor
          .select({ key: memberSkillTable.skillId, ...person })
          .from(memberSkillTable)
          .innerJoin(
            workspaceUserTable,
            and(
              eq(workspaceUserTable.workspaceId, memberSkillTable.workspaceId),
              eq(workspaceUserTable.userId, memberSkillTable.userId),
            ),
          )
          .innerJoin(userTable, eq(userTable.id, memberSkillTable.userId))
          .where(
            and(
              eq(memberSkillTable.workspaceId, workspaceId),
              inArray(memberSkillTable.skillId, skillIds),
              isPersonSql,
            ),
          )
      : [],
  ]);
  const byKey = (
    rows: {
      key: string | null;
      id: string;
      name: string;
      image: string | null;
    }[],
  ) => {
    const map = new Map<string, Person[]>();
    for (const { key, ...row } of rows) {
      if (!key) continue;
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return map;
  };
  const departments = byKey(inDepartments);
  const skills = byKey(holders);
  const people_ = new Map(
    people.map((p) => [p.id, { id: p.id, name: p.name, image: p.image }]),
  );
  for (const assignment of assignments) {
    const { kind, id } = targetOf(assignment);
    const list =
      kind === "person"
        ? [people_.get(id)].filter((p): p is Person => Boolean(p))
        : ((kind === "department" ? departments : skills).get(id) ?? []);
    out.set(
      assignment.id,
      [...list].sort((a, b) => a.name.localeCompare(b.name)),
    );
  }
  return out;
}

/** Whether `userId` is among the people of the assignment now. */
export async function isInRoster(
  executor: Executor,
  workspaceId: string,
  assignment: AssignmentRow,
  userId: string,
) {
  const roster = await rostersOf(executor, workspaceId, [assignment]);
  return (roster.get(assignment.id) ?? []).some((p) => p.id === userId);
}

async function targetNames(
  workspaceId: string,
  rows: readonly AssignmentRow[],
) {
  const pick = (kind: TrainingTargetKind) =>
    rows.filter((r) => r.targetKind === kind).map((r) => targetOf(r).id);
  const [users, departments, skills] = await Promise.all([
    pick("person").length
      ? db
          .select({ id: userTable.id, name: userTable.name })
          .from(userTable)
          .where(inArray(userTable.id, pick("person")))
      : [],
    pick("department").length
      ? db
          .select({ id: departmentTable.id, name: departmentTable.name })
          .from(departmentTable)
          .where(
            and(
              eq(departmentTable.workspaceId, workspaceId),
              inArray(departmentTable.id, pick("department")),
            ),
          )
      : [],
    pick("skill").length
      ? db
          .select({ id: skillTable.id, name: skillTable.name })
          .from(skillTable)
          .where(
            and(
              eq(skillTable.workspaceId, workspaceId),
              inArray(skillTable.id, pick("skill")),
            ),
          )
      : [],
  ]);
  return new Map(
    [...users, ...departments, ...skills].map((r) => [r.id, r.name]),
  );
}

/** A course's assignments with how far their people are. */
export async function listAssignments(workspaceId: string, courseId: string) {
  await loadCourse(db, workspaceId, courseId);
  const rows = await db
    .select()
    .from(trainingAssignmentTable)
    .where(eq(trainingAssignmentTable.courseId, courseId))
    .orderBy(desc(trainingAssignmentTable.createdAt));
  const [rosters, names, done, today] = await Promise.all([
    rostersOf(db, workspaceId, rows),
    targetNames(workspaceId, rows),
    rows.length
      ? db
          .select({
            assignmentId: trainingCompletionTable.assignmentId,
            userId: trainingCompletionTable.userId,
          })
          .from(trainingCompletionTable)
          .where(
            inArray(
              trainingCompletionTable.assignmentId,
              rows.map((r) => r.id),
            ),
          )
      : [],
    workspaceToday(workspaceId),
  ]);
  const doneBy = new Set(done.map((d) => `${d.assignmentId}:${d.userId}`));
  return rows.map((row) => {
    const people = rosters.get(row.id) ?? [];
    const finished = people.filter((p) =>
      doneBy.has(`${row.id}:${p.id}`),
    ).length;
    const late = row.dueOn && row.dueOn < today ? people.length - finished : 0;
    const target = targetOf(row);
    return {
      id: row.id,
      courseId: row.courseId,
      targetKind: target.kind,
      targetId: target.id,
      targetName: names.get(target.id) ?? null,
      dueOn: row.dueOn,
      note: row.note,
      people: people.length,
      done: finished,
      overdue: late,
      createdAt: row.createdAt,
    };
  });
}

/** Each person of an assignment: state, finish day, method, score, tries. */
export async function assignmentRoster(
  workspaceId: string,
  assignmentId: string,
) {
  const assignment = await loadAssignment(db, workspaceId, assignmentId);
  const [rosters, completions, attempts, today] = await Promise.all([
    rostersOf(db, workspaceId, [assignment]),
    db
      .select()
      .from(trainingCompletionTable)
      .where(eq(trainingCompletionTable.assignmentId, assignmentId)),
    db
      .select({
        userId: trainingAttemptTable.userId,
        tries: sql<number>`count(*)::int`,
        best: sql<number>`max(${trainingAttemptTable.score})::int`,
      })
      .from(trainingAttemptTable)
      .where(eq(trainingAttemptTable.assignmentId, assignmentId))
      .groupBy(trainingAttemptTable.userId),
    workspaceToday(workspaceId),
  ]);
  const completionOf = new Map(completions.map((c) => [c.userId, c]));
  const triesOf = new Map(attempts.map((a) => [a.userId, a]));
  const people = rosters.get(assignment.id) ?? [];
  // People who finished but have since left the target stay on the list.
  const left = completions.filter(
    (c) => !people.some((p) => p.id === c.userId),
  );
  const leftPeople = left.length
    ? await db
        .select({
          id: userTable.id,
          name: userTable.name,
          image: userTable.image,
        })
        .from(userTable)
        .where(
          inArray(
            userTable.id,
            left.map((c) => c.userId),
          ),
        )
    : [];
  return [...people, ...leftPeople].map((person) => {
    const completion = completionOf.get(person.id) ?? null;
    const tries = triesOf.get(person.id);
    return {
      person,
      inTarget: people.some((p) => p.id === person.id),
      state: assignmentState({
        dueOn: assignment.dueOn,
        completedOn: completion?.completedOn ?? null,
        today,
        dueSoonDays: DUE_SOON_DAYS,
      }),
      completionId: completion?.id ?? null,
      completedOn: completion?.completedOn ?? null,
      method: completion?.method ?? null,
      score: completion?.score ?? tries?.best ?? null,
      attempts: tries?.tries ?? 0,
    };
  });
}

async function checkTargets(workspaceId: string, targets: readonly Target[]) {
  const pick = (kind: TrainingTargetKind) => [
    ...new Set(targets.filter((t) => t.kind === kind).map((t) => t.id)),
  ];
  const people = pick("person");
  if (people.length) {
    const found = await peopleOf(db, workspaceId, people);
    if (found.length !== people.length) {
      throw new HTTPException(404, { message: PERSON_NOT_FOUND });
    }
  }
  const departments = pick("department");
  if (departments.length) {
    const found = await db
      .select({ id: departmentTable.id })
      .from(departmentTable)
      .where(
        and(
          eq(departmentTable.workspaceId, workspaceId),
          inArray(departmentTable.id, departments),
        ),
      );
    if (found.length !== departments.length) {
      throw new HTTPException(404, { message: "Department not found" });
    }
  }
  const skills = pick("skill");
  if (skills.length) {
    const found = await db
      .select({ id: skillTable.id })
      .from(skillTable)
      .where(
        and(
          eq(skillTable.workspaceId, workspaceId),
          inArray(skillTable.id, skills),
        ),
      );
    if (found.length !== skills.length) {
      throw new HTTPException(404, { message: "Skill not found" });
    }
  }
}

const targetColumns = (target: Target) => ({
  targetKind: target.kind,
  userId: target.kind === "person" ? target.id : null,
  departmentId: target.kind === "department" ? target.id : null,
  skillId: target.kind === "skill" ? target.id : null,
});

/**
 * Assigns an active course. A target that already has an assignment of
 * this course that isn't past its due day is skipped, so pressing Assign
 * twice does no harm.
 */
export async function createAssignments(
  caller: Caller,
  courseId: string,
  input: { targets: Target[]; dueOn?: string | null; note?: string | null },
) {
  const { workspaceId } = caller;
  if (input.targets.length === 0) bad("targets: name at least one");
  if (input.targets.length > MAX_TARGETS)
    bad(`targets: at most ${MAX_TARGETS}`);
  const today = await workspaceToday(workspaceId);
  if (input.dueOn && input.dueOn < today) bad("dueOn: not a day in the past");
  const note = cleanNotes(input.note, "note", MAX_NOTE);
  await checkTargets(workspaceId, input.targets);
  const created = await db.transaction(async (tx) => {
    const course = await loadCourse(tx, workspaceId, courseId, { lock: true });
    if (course.status !== "active") {
      throw new HTTPException(409, {
        message: "Publish the course before you assign it",
      });
    }
    const open = await tx
      .select()
      .from(trainingAssignmentTable)
      .where(
        and(
          eq(trainingAssignmentTable.courseId, courseId),
          sql`(${trainingAssignmentTable.dueOn} is null or ${trainingAssignmentTable.dueOn} >= ${today})`,
        ),
      );
    const taken = new Set(
      open.map((row) => `${row.targetKind}:${targetOf(row).id}`),
    );
    const rows: AssignmentRow[] = [];
    for (const target of input.targets) {
      const key = `${target.kind}:${target.id}`;
      if (taken.has(key)) continue;
      taken.add(key);
      const [row] = await tx
        .insert(trainingAssignmentTable)
        .values({
          workspaceId,
          courseId,
          ...targetColumns(target),
          dueOn: input.dueOn ?? null,
          note,
          createdBy: caller.userId,
        })
        .returning();
      if (row) rows.push(row);
    }
    return { course, rows };
  });
  for (const row of created.rows) {
    const target = targetOf(row);
    await publishEvent(TRAINING_EVENTS.assigned, {
      ...caller,
      assignmentId: row.id,
      courseId,
      title: created.course.title,
      targetKind: target.kind,
      targetId: target.id,
      dueOn: row.dueOn,
    });
  }
  if (created.rows.length > 0) {
    await publishTrainingChange({
      workspaceId,
      recordType: "course",
      recordId: courseId,
    });
  }
  return {
    created: created.rows.length,
    skipped: input.targets.length - created.rows.length,
    assignmentIds: created.rows.map((row) => row.id),
  };
}

/** A new due day or note; a new due day sends its reminders again. */
export async function updateAssignment(
  caller: Caller,
  assignmentId: string,
  input: { dueOn?: string | null; note?: string | null },
) {
  const { workspaceId } = caller;
  const today = await workspaceToday(workspaceId);
  if (input.dueOn && input.dueOn < today) bad("dueOn: not a day in the past");
  const row = await db.transaction(async (tx) => {
    const before = await loadAssignment(tx, workspaceId, assignmentId);
    const set: Partial<AssignmentRow> = {};
    if (input.note !== undefined)
      set.note = cleanNotes(input.note, "note", MAX_NOTE);
    if (input.dueOn !== undefined && input.dueOn !== before.dueOn) {
      set.dueOn = input.dueOn;
      await tx
        .delete(trainingNoticeTable)
        .where(
          and(
            eq(trainingNoticeTable.assignmentId, assignmentId),
            inArray(trainingNoticeTable.kind, ["due_soon", "overdue"]),
          ),
        );
    }
    if (Object.keys(set).length === 0) return before;
    const [after] = await tx
      .update(trainingAssignmentTable)
      .set(set)
      .where(eq(trainingAssignmentTable.id, assignmentId))
      .returning();
    return after ?? before;
  });
  await publishTrainingChange({
    workspaceId,
    recordType: "assignment",
    recordId: row.id,
  });
  return row;
}

/** Takes the assignment away; completions stay in each person's history. */
export async function deleteAssignment(caller: Caller, assignmentId: string) {
  const { workspaceId } = caller;
  const row = await loadAssignment(db, workspaceId, assignmentId);
  await db
    .delete(trainingAssignmentTable)
    .where(eq(trainingAssignmentTable.id, assignmentId));
  const target = targetOf(row);
  await publishEvent(TRAINING_EVENTS.unassigned, {
    ...caller,
    assignmentId,
    courseId: row.courseId,
    targetKind: target.kind,
    targetId: target.id,
  });
  await publishTrainingChange({
    workspaceId,
    recordType: "course",
    recordId: row.courseId,
  });
  return { deleted: true as const };
}

type Granted = {
  skill: { id: string; name: string };
  person: { id: string; name: string };
  row: Awaited<ReturnType<typeof writeHolder>>["row"];
  isNew: boolean;
  changed: boolean;
};

/**
 * Writes the completion and, when the course grants a skill and the People
 * app is on, gives or renews the skill in the same transaction. Returns
 * what to announce after the commit.
 */
export async function writeCompletion(
  tx: Transaction,
  input: {
    caller: Caller;
    course: CourseRow;
    assignment: AssignmentRow;
    person: { id: string; name: string };
    method: TrainingCompletionMethod;
    score: number | null;
    completedOn: string;
    note?: string | null;
    today: string;
  },
) {
  const { caller, course, assignment, person } = input;
  let granted: Granted | null = null;
  if (course.grantSkillId && (await isPeopleAppOn(caller.workspaceId))) {
    const [skill] = await tx
      .select({
        id: skillTable.id,
        name: skillTable.name,
        validDays: skillTable.validDays,
      })
      .from(skillTable)
      .where(eq(skillTable.id, course.grantSkillId))
      .limit(1);
    if (skill) {
      const written = await writeHolder(tx, {
        ...caller,
        skill,
        person,
        grant: {
          trainedOn: input.completedOn,
          expiresOn: skillExpiry(
            input.completedOn,
            course.skillValidDays,
            skill.validDays,
          ),
        },
        today: input.today,
      });
      granted = { skill, person, ...written };
    }
  }
  const [completion] = await tx
    .insert(trainingCompletionTable)
    .values({
      workspaceId: caller.workspaceId,
      courseId: course.id,
      assignmentId: assignment.id,
      userId: person.id,
      completedOn: input.completedOn,
      method: input.method,
      score: input.score,
      note: input.note ?? null,
      memberSkillId: granted?.row.id ?? null,
      skillCreated: granted?.isNew ?? false,
      recordedBy: caller.userId,
    })
    .onConflictDoNothing()
    .returning();
  if (!completion) {
    throw new HTTPException(409, { message: "This is already done" });
  }
  return { completion, granted };
}

/** After the commit: hints, the completion event (no score) and the skill. */
export async function announceCompletion(
  caller: Caller,
  done: Awaited<ReturnType<typeof writeCompletion>>,
) {
  const { completion, granted } = done;
  await publishTrainingChange({
    workspaceId: caller.workspaceId,
    recordType: "completion",
    recordId: completion.id,
  });
  await publishEvent(TRAINING_EVENTS.completed, {
    ...caller,
    completionId: completion.id,
    courseId: completion.courseId,
    assignmentId: completion.assignmentId,
    personId: completion.userId,
    completedOn: completion.completedOn,
    method: completion.method,
    skillId: granted?.skill.id ?? null,
  });
  if (granted?.changed) {
    await announceHolder(
      caller,
      granted.isNew ? "member_skill.granted" : "member_skill.updated",
      granted.skill,
      granted.person,
      granted.row,
    );
  }
}

/** Someone with training:assign records that a person finished. */
export async function recordCompletion(
  caller: Caller,
  assignmentId: string,
  input: { userId: string; completedOn?: string; note?: string | null },
) {
  const { workspaceId } = caller;
  const today = await workspaceToday(workspaceId);
  const completedOn = input.completedOn ?? today;
  if (completedOn > today) bad("completedOn: not a day in the future");
  const note = cleanNotes(input.note, "note", MAX_NOTE);
  const [person] = await peopleOf(db, workspaceId, [input.userId]);
  if (!person) throw new HTTPException(404, { message: PERSON_NOT_FOUND });
  const done = await db.transaction(async (tx) => {
    const assignment = await loadAssignment(tx, workspaceId, assignmentId);
    const course = await loadCourse(tx, workspaceId, assignment.courseId, {
      lock: true,
    });
    if (!(await isInRoster(tx, workspaceId, assignment, person.id))) {
      throw new HTTPException(422, {
        message: "This person isn't among the people of this assignment",
      });
    }
    return writeCompletion(tx, {
      caller,
      course,
      assignment,
      person,
      method: "manual",
      score: null,
      completedOn,
      note,
      today,
    });
  });
  await announceCompletion(caller, done);
  return { id: done.completion.id };
}

/**
 * Removes a completion. A skill this completion gave is taken back unless
 * another completion still backs it; a skill the person already had stays.
 */
export async function removeCompletion(caller: Caller, completionId: string) {
  const { workspaceId } = caller;
  const removed = await db.transaction(async (tx) => {
    const [row] = await tx
      .delete(trainingCompletionTable)
      .where(
        and(
          eq(trainingCompletionTable.workspaceId, workspaceId),
          eq(trainingCompletionTable.id, completionId),
        ),
      )
      .returning();
    if (!row) throw new HTTPException(404, { message: COMPLETION_NOT_FOUND });
    let revoke: { skillId: string; userId: string } | null = null;
    if (row.memberSkillId && row.skillCreated) {
      const [backer] = await tx
        .select({ id: trainingCompletionTable.id })
        .from(trainingCompletionTable)
        .where(eq(trainingCompletionTable.memberSkillId, row.memberSkillId))
        .limit(1);
      if (!backer) {
        const [held] = await tx
          .select({ skillId: memberSkillTable.skillId })
          .from(memberSkillTable)
          .where(eq(memberSkillTable.id, row.memberSkillId))
          .limit(1);
        if (held) revoke = { skillId: held.skillId, userId: row.userId };
      } else {
        // The skill is now owed to the other completion.
        await tx
          .update(trainingCompletionTable)
          .set({ skillCreated: true })
          .where(eq(trainingCompletionTable.id, backer.id));
      }
    }
    return { row, revoke };
  });
  if (removed.revoke && (await isPeopleAppOn(workspaceId))) {
    try {
      await removeHolder(caller, removed.revoke.skillId, removed.revoke.userId);
    } catch (error) {
      if (!(error instanceof HTTPException && error.status === 404))
        throw error;
    }
  }
  await publishEvent(TRAINING_EVENTS.completionRemoved, {
    ...caller,
    completionId,
    courseId: removed.row.courseId,
    assignmentId: removed.row.assignmentId,
    personId: removed.row.userId,
    skillRemoved: Boolean(removed.revoke),
  });
  await publishTrainingChange({
    workspaceId,
    recordType: "completion",
    recordId: completionId,
  });
  return { deleted: true as const, skillRemoved: Boolean(removed.revoke) };
}

/** A person's completions, newest first: for their page and My training. */
export async function personCompletions(workspaceId: string, userId: string) {
  return db
    .select({
      id: trainingCompletionTable.id,
      courseId: trainingCompletionTable.courseId,
      courseTitle: trainingCourseTable.title,
      completedOn: trainingCompletionTable.completedOn,
      method: trainingCompletionTable.method,
      score: trainingCompletionTable.score,
    })
    .from(trainingCompletionTable)
    .innerJoin(
      trainingCourseTable,
      eq(trainingCourseTable.id, trainingCompletionTable.courseId),
    )
    .where(
      and(
        eq(trainingCompletionTable.workspaceId, workspaceId),
        eq(trainingCompletionTable.userId, userId),
      ),
    )
    .orderBy(
      desc(trainingCompletionTable.completedOn),
      asc(trainingCourseTable.title),
    );
}
