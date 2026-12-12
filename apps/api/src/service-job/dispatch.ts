import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import {
  and,
  asc,
  between,
  count,
  eq,
  inArray,
  isNull,
  notExists,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { closedDays } from "../calendar/service";
import db from "../database";
import {
  projectTable,
  serviceAssignmentTable,
  serviceJobTable,
  taskTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { absencesBetween, workProfiles } from "../people/service";
import { loadPeopleSettings } from "../people/settings";
import { notHiddenProject, usersWhoCanSeeProject } from "../project/visibility";
import { SERVICE_EVENTS } from "../service/types";
import { listDays, shiftDate } from "../utils/calendar-date";
import { memberIdsWith } from "../utils/member-ids-with";
import { workspaceToday } from "../utils/timezone";
import { assertOpen, type JobCall, jobHistory, onJob } from "./action";
import { announceVisit } from "./notify";
import { isLiveJob, type JobReader, jobsByIds } from "./queries";
import { announceJob, type ServiceJobRow } from "./service";

// Who goes to which job on which day. The board shows what doesn't fit
// (more hours than a day has, a person who is away) and never stops anyone:
// the dispatcher knows more than the plan.

const visits = serviceAssignmentTable;
const MAX_WAITING = 100;

export type PlanWarning = {
  code: "double_booked" | "absent";
  day: string;
  /** Planned that day, and what a day has; for double_booked. */
  hours: string | null;
  capacity: string | null;
};

/** Hours in a working day, per person. */
async function dailyHours(
  executor: Executor,
  workspaceId: string,
  userIds: readonly string[],
): Promise<(userId: string) => string> {
  const [settings, profiles] = await Promise.all([
    loadPeopleSettings(executor, workspaceId),
    workProfiles(executor, workspaceId, userIds),
  ]);
  return (userId) =>
    roundDecimal(
      String(
        Number(profiles.get(userId)?.weeklyHours ?? settings.weeklyHours) / 5,
      ),
      2,
    );
}

/** The days and the jobs that nobody is sent to yet. */
export async function dispatchBoard(
  reader: JobReader,
  input: { from: string; days: number },
) {
  const { workspaceId } = reader;
  const days = listDays(input.from, shiftDate(input.from, input.days - 1));
  const to = days.at(-1) ?? input.from;
  const today = await workspaceToday(workspaceId);
  const [technicians, rows, closed] = await Promise.all([
    memberIdsWith(workspaceId, { service_job: ["update"] }),
    db
      .select({
        visit: visits,
        projectId: taskTable.projectId,
      })
      .from(visits)
      .innerJoin(serviceJobTable, eq(serviceJobTable.id, visits.jobId))
      .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .where(
        and(
          eq(visits.workspaceId, workspaceId),
          between(visits.day, input.from, to),
          isLiveJob,
          sql`${serviceJobTable.status} <> 'cancelled'`,
        ),
      )
      .orderBy(asc(visits.position), asc(visits.createdAt)),
    closedDays(db, { workspaceId, from: input.from, to }),
  ]);
  const userIds = [
    ...new Set([...technicians, ...rows.map(({ visit }) => visit.userId)]),
  ];
  const [people, hours, away, jobs, waiting, [waitingCount]] =
    await Promise.all([
      userIds.length
        ? db
            .select({
              id: userTable.id,
              name: userTable.name,
              image: userTable.image,
            })
            .from(userTable)
            .where(inArray(userTable.id, userIds))
            .orderBy(asc(sql`lower(${userTable.name})`), asc(userTable.id))
        : [],
      dailyHours(db, workspaceId, userIds),
      absencesBetween(db, { workspaceId, from: input.from, to, userIds }),
      jobsByIds(reader, [...new Set(rows.map(({ visit }) => visit.jobId))]),
      unplannedJobs(reader, today),
      db
        .select({ value: count() })
        .from(serviceJobTable)
        .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
        .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
        .where(isUnplanned(reader, today)),
    ]);
  const byId = new Map(jobs.map((job) => [job.id, job]));
  return {
    days,
    today,
    closedDays: [...closed],
    people: people.map((person) => ({
      ...person,
      hoursPerDay: hours(person.id),
      away: away
        .filter((absence) => absence.userId === person.id)
        .flatMap((absence) =>
          days
            .filter((day) => day >= absence.from && day <= absence.to)
            .map((day) => ({ day, hours: absence.hours })),
        ),
    })),
    visits: rows.map(({ visit }) => {
      const job = byId.get(visit.jobId) ?? null;
      return {
        id: visit.id,
        userId: visit.userId,
        day: visit.day,
        hours: roundDecimal(visit.hours, 2),
        // A job of a project the reader can't see only says "busy".
        note: job ? visit.note : null,
        job,
      };
    }),
    waiting,
    waitingTotal: waitingCount?.value ?? 0,
  };
}

const isUnplanned = (reader: JobReader, today: string) =>
  and(
    eq(serviceJobTable.workspaceId, reader.workspaceId),
    isLiveJob,
    notHiddenProject(taskTable.projectId, reader.hiddenProjectIds),
    inArray(serviceJobTable.status, ["open", "in_progress"]),
    notExists(
      db
        .select({ one: sql`1` })
        .from(visits)
        .where(
          and(
            eq(visits.jobId, serviceJobTable.id),
            sql`${visits.day} >= ${today}`,
          ),
        ),
    ),
  );

/** Open jobs nobody is sent to from today on, the most pressing first. */
async function unplannedJobs(reader: JobReader, today: string) {
  const rows = await db
    .select({ id: serviceJobTable.id })
    .from(serviceJobTable)
    .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(isUnplanned(reader, today))
    .orderBy(
      sql`${taskTable.dueDate} asc nulls last`,
      asc(serviceJobTable.createdAt),
    )
    .limit(MAX_WAITING);
  return jobsByIds(
    reader,
    rows.map((row) => row.id),
  );
}

/** What doesn't fit on a person's day; data for the screen, never a stop. */
async function planWarnings(
  executor: Executor,
  workspaceId: string,
  userId: string,
  day: string,
): Promise<PlanWarning[]> {
  const [planned, hours, away] = await Promise.all([
    executor
      .select({ hours: visits.hours, jobId: visits.jobId })
      .from(visits)
      .innerJoin(serviceJobTable, eq(serviceJobTable.id, visits.jobId))
      .innerJoin(taskTable, eq(taskTable.id, serviceJobTable.taskId))
      .where(
        and(
          eq(visits.workspaceId, workspaceId),
          eq(visits.userId, userId),
          eq(visits.day, day),
          isNull(taskTable.deletedAt),
          sql`${serviceJobTable.status} <> 'cancelled'`,
        ),
      ),
    dailyHours(executor, workspaceId, [userId]),
    absencesBetween(executor, {
      workspaceId,
      from: day,
      to: day,
      userIds: [userId],
    }),
  ]);
  const total = planned.reduce((sum, row) => addDecimal(sum, row.hours), "0");
  const capacity = hours(userId);
  return [
    ...(planned.length > 1 && compareDecimal(total, capacity) > 0
      ? [{ code: "double_booked" as const, day, hours: total, capacity }]
      : []),
    ...(away.length > 0
      ? [{ code: "absent" as const, day, hours: null, capacity: null }]
      : []),
  ];
}

/** 422 unless the person is in the workspace and sees the job's project. */
async function assertCanGo(
  executor: Executor,
  job: ServiceJobRow,
  userId: string,
): Promise<string> {
  const [member] = await executor
    .select({ id: userTable.id, name: userTable.name })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, job.workspaceId),
        eq(workspaceUserTable.userId, userId),
      ),
    )
    .limit(1);
  if (
    !member ||
    !(await usersWhoCanSeeProject(job.projectId, [userId])).has(userId)
  ) {
    throw new HTTPException(422, {
      message: "This person can't see the job's project",
    });
  }
  return member.name;
}

const checkedHours = (value: string): string => {
  if (compareDecimal(value, "0") <= 0 || compareDecimal(value, "24") > 0) {
    throw new HTTPException(400, {
      message: "hours: more than 0 and at most 24",
    });
  }
  return roundDecimal(value, 2);
};

export type Planned = { id: string; warnings: PlanWarning[] };

export function planVisit(
  call: JobCall & {
    personId: string;
    day: string;
    hours: string;
    note?: string | null;
  },
): Promise<Planned> {
  return onJob(call, "visit_plan", async (job, context) => {
    const { tx } = context;
    assertOpen(job, "assign");
    const hours = checkedHours(call.hours);
    const name = await assertCanGo(tx, job, call.personId);
    const [visit] = await tx
      .insert(visits)
      .values({
        workspaceId: job.workspaceId,
        jobId: job.id,
        userId: call.personId,
        day: call.day,
        hours,
        note: call.note?.trim() || null,
        createdBy: call.userId,
      })
      .onConflictDoNothing()
      .returning({ id: visits.id });
    if (!visit) {
      throw new HTTPException(409, {
        message: `${name} is on this job that day already`,
      });
    }
    await jobHistory(context, job, call.userId, "visit_planned", {
      person: name,
      day: call.day,
      hours,
    });
    announceVisit(context, {
      job,
      userId: call.personId,
      day: call.day,
      actorId: call.userId,
    });
    await announceJob(context, job, SERVICE_EVENTS.jobAssigned, call.userId, {
      person: { old: null, new: name },
      day: { old: null, new: call.day },
    });
    return {
      id: visit.id,
      warnings: await planWarnings(
        tx,
        job.workspaceId,
        call.personId,
        call.day,
      ),
    };
  });
}

/** The job of a visit of this workspace; 404 for any other. */
export async function jobOfVisit(
  workspaceId: string,
  visitId: string,
): Promise<string> {
  const [visit] = await db
    .select({ jobId: visits.jobId })
    .from(visits)
    .where(and(eq(visits.id, visitId), eq(visits.workspaceId, workspaceId)))
    .limit(1);
  if (!visit) throw visitGone();
  return visit.jobId;
}
const visitGone = () => new HTTPException(404, { message: "Visit not found" });

async function lockVisit(
  tx: Parameters<Parameters<typeof onJob>[2]>[1]["tx"],
  jobId: string,
  visitId: string,
) {
  const [visit] = await tx
    .select()
    .from(visits)
    .where(and(eq(visits.id, visitId), eq(visits.jobId, jobId)))
    .for("update");
  if (!visit) throw visitGone();
  return visit;
}

/**
 * Another day, person, length or note. Moved onto a day the person is on
 * this job already, the two become one visit.
 */
export function changeVisit(
  call: JobCall & {
    visitId: string;
    personId?: string;
    day?: string;
    hours?: string;
    note?: string | null;
  },
): Promise<Planned> {
  return onJob(call, "visit_change", async (job, context) => {
    const { tx } = context;
    assertOpen(job, "assign");
    const visit = await lockVisit(tx, job.id, call.visitId);
    const userId = call.personId ?? visit.userId;
    const day = call.day ?? visit.day;
    let hours = call.hours ? checkedHours(call.hours) : visit.hours;
    const name = await assertCanGo(tx, job, userId);
    const moved = userId !== visit.userId || day !== visit.day;
    const [there] = moved
      ? await tx
          .select()
          .from(visits)
          .where(
            and(
              eq(visits.jobId, job.id),
              eq(visits.userId, userId),
              eq(visits.day, day),
            ),
          )
          .for("update")
      : [];
    if (there) {
      hours = addDecimal(hours, there.hours);
      if (compareDecimal(hours, "24") > 0) hours = "24";
      await tx.delete(visits).where(eq(visits.id, there.id));
    }
    await tx
      .update(visits)
      .set({
        userId,
        day,
        hours,
        note:
          call.note === undefined
            ? (visit.note ?? there?.note ?? null)
            : call.note?.trim() || null,
      })
      .where(eq(visits.id, visit.id));
    await jobHistory(context, job, call.userId, "visit_changed", {
      person: name,
      day: { from: visit.day, to: day },
      hours: roundDecimal(hours, 2),
    });
    if (moved) {
      announceVisit(context, { job, userId, day, actorId: call.userId });
    }
    await announceJob(
      context,
      job,
      moved ? SERVICE_EVENTS.jobAssigned : null,
      call.userId,
      { person: { old: null, new: name }, day: { old: visit.day, new: day } },
    );
    return {
      id: visit.id,
      warnings: await planWarnings(tx, job.workspaceId, userId, day),
    };
  });
}

/** Takes a visit off the board, also of a job that is over. */
export function removeVisit(call: JobCall & { visitId: string }) {
  return onJob(call, "visit_remove", async (job, context) => {
    const { tx } = context;
    const visit = await lockVisit(tx, job.id, call.visitId);
    const [person] = await tx
      .select({ name: userTable.name })
      .from(userTable)
      .where(eq(userTable.id, visit.userId));
    await tx.delete(visits).where(eq(visits.id, visit.id));
    await jobHistory(context, job, call.userId, "visit_removed", {
      person: person?.name ?? null,
      day: visit.day,
    });
    await announceJob(context, job, null, call.userId);
    return { id: visit.id, deleted: true as const };
  });
}
