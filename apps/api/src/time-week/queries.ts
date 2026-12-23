import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  hoursOfPeople,
  peopleInReach,
  recordHistory,
} from "../attendance/queries";
import {
  decidesHoursOf,
  type HoursReach,
  seesHoursOf,
} from "../attendance/reach";
import db from "../database";
import {
  projectTable,
  taskTable,
  timeEntryTable,
  timeWeekTable,
  userTable,
  workOrderOperationTable,
} from "../database/schema";
import { peopleOf } from "../people/members";
import { loadPeopleSettings } from "../people/settings";
import { PERSON_NOT_FOUND } from "../people/types";
import { getWorkspaceTimezone, todayInTimezone } from "../utils/timezone";
import { localDateString } from "../utils/zoned-date";
import { historyId, utc, type Week } from "./actions";
import { TIME_WEEK_RECORD_TYPE } from "./types";
import { daysOfWeek, weekRange } from "./week";

// A person's week: their time per task and day, next to when they were there
// and what was planned. Time in projects the reader can't see is in the
// totals, without its task, so the sum somebody signs is the whole one.

const decider = { id: userTable.id, name: userTable.name };

function weekInfo(week: Week, by: { id: string; name: string } | null) {
  return {
    id: week.id,
    status: week.status,
    minutes: week.minutes,
    note: week.note,
    submittedAt: week.submittedAt,
    decidedAt: week.decidedAt,
    decidedBy: by,
    reason: week.reason,
  };
}

/** SQL: the entry started in this week. */
function inWeek(weekStart: string, timezone: string) {
  const range = weekRange(weekStart, timezone);
  return and(
    sql`${timeEntryTable.startTime} >= ${utc(range.from)}`,
    sql`${timeEntryTable.startTime} < ${utc(range.until)}`,
  );
}

async function entriesOfWeek(input: {
  workspaceId: string;
  userId: string;
  weekStart: string;
  timezone: string;
}) {
  return db
    .select({
      id: timeEntryTable.id,
      startTime: timeEntryTable.startTime,
      endTime: timeEntryTable.endTime,
      duration: timeEntryTable.duration,
      description: timeEntryTable.description,
      billable: timeEntryTable.billable,
      correctsId: timeEntryTable.correctsId,
      operationName: workOrderOperationTable.name,
      taskId: taskTable.id,
      title: taskTable.title,
      number: taskTable.number,
      taskDeletedAt: taskTable.deletedAt,
      projectId: projectTable.id,
      projectName: projectTable.name,
      projectSlug: projectTable.slug,
      projectDeletedAt: projectTable.deletedAt,
    })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .where(
      and(
        eq(timeEntryTable.userId, input.userId),
        eq(projectTable.workspaceId, input.workspaceId),
        inWeek(input.weekStart, input.timezone),
      ),
    )
    .orderBy(
      asc(projectTable.name),
      asc(taskTable.number),
      asc(timeEntryTable.startTime),
      asc(timeEntryTable.createdAt),
    );
}

export async function weekOfPerson(
  who: HoursReach,
  input: {
    userId: string;
    weekStart: string;
    hiddenProjectIds: readonly string[];
  },
) {
  const { workspaceId } = who;
  const { userId, weekStart } = input;
  const [person] = seesHoursOf(who, userId)
    ? await peopleOf(db, workspaceId, [userId])
    : [];
  if (!person) throw new HTTPException(404, { message: PERSON_NOT_FOUND });
  const [settings, timezone] = await Promise.all([
    loadPeopleSettings(db, workspaceId),
    getWorkspaceTimezone(workspaceId),
  ]);
  const today = todayInTimezone(timezone);
  const days = daysOfWeek(weekStart);
  const [entries, hours, [row], history] = await Promise.all([
    entriesOfWeek({ workspaceId, userId, weekStart, timezone }),
    hoursOfPeople({ workspaceId, userIds: [userId], days }),
    db
      .select({ week: timeWeekTable, by: decider })
      .from(timeWeekTable)
      .leftJoin(userTable, eq(userTable.id, timeWeekTable.decidedBy))
      .where(
        and(
          eq(timeWeekTable.workspaceId, workspaceId),
          eq(timeWeekTable.userId, userId),
          eq(timeWeekTable.weekStart, weekStart),
        ),
      )
      .limit(1),
    recordHistory(
      workspaceId,
      TIME_WEEK_RECORD_TYPE,
      historyId({ userId, weekStart }),
    ),
  ]);
  const week = row?.week ?? null;
  const there = hours.get(userId);

  type Entry = (typeof entries)[number];
  const hidden = new Set(input.hiddenProjectIds);
  const byTask = new Map<string, Entry[]>();
  for (const entry of entries) {
    // Everything out of sight is one line, without a name.
    const key = hidden.has(entry.projectId) ? "" : entry.taskId;
    byTask.set(key, [...(byTask.get(key) ?? []), entry]);
  }
  const dayOf = (entry: Entry) => localDateString(entry.startTime, timezone);
  const perDay = (list: readonly Entry[]) =>
    days.map((day) =>
      list
        .filter((entry) => entry.endTime && dayOf(entry) === day)
        .reduce((sum, entry) => sum + (entry.duration ?? 0), 0),
    );
  const total = (list: readonly number[]) =>
    list.reduce((sum, value) => sum + value, 0);

  const rows = [...byTask].map(([taskId, list]) => {
    const first = list[0] as Entry;
    const seconds = perDay(list);
    return {
      task: taskId
        ? {
            id: taskId,
            title: first.title,
            number: first.number,
            projectId: first.projectId,
            projectName: first.projectName,
            projectSlug: first.projectSlug,
            inTrash:
              first.taskDeletedAt !== null || first.projectDeletedAt !== null,
          }
        : null,
      days: seconds,
      seconds: total(seconds),
      entries: taskId
        ? list.map((entry) => ({
            id: entry.id,
            day: dayOf(entry),
            startTime: entry.startTime,
            endTime: entry.endTime,
            seconds: entry.endTime ? (entry.duration ?? 0) : null,
            description: entry.description,
            billable: entry.billable,
            correctsId: entry.correctsId,
            operationName: entry.operationName,
          }))
        : [],
    };
  });
  const totals = perDay(entries);
  const running = entries.some((entry) => !entry.endTime);
  const own = userId === who.userId;
  const decides = settings.weekSignOff && decidesHoursOf(who, userId);
  return {
    person: { id: person.id, name: person.name, image: person.image },
    weekStart,
    today,
    timeZone: timezone,
    signOff: settings.weekSignOff,
    attendanceOn: settings.attendance,
    week: week && weekInfo(week, row?.by?.id ? row.by : null),
    running,
    rows,
    days: days.map((day, index) => {
      const hoursOfDay = there?.days[index];
      return {
        day,
        seconds: totals[index] ?? 0,
        attendanceSeconds: hoursOfDay?.seconds ?? 0,
        plannedSeconds: hoursOfDay?.plannedSeconds ?? 0,
        overtimeSeconds: hoursOfDay?.overtimeSeconds ?? 0,
        closed: hoursOfDay?.closed ?? false,
        away: hoursOfDay?.away ?? null,
      };
    }),
    seconds: total(totals),
    ...attendanceOf(there),
    history,
    may: {
      submit:
        settings.weekSignOff &&
        own &&
        (!week || week.status === "returned") &&
        !running &&
        weekStart <= today,
      withdraw: own && week?.status === "submitted",
      decide: decides && week?.status === "submitted",
      reopen: decides && week?.status === "approved",
      correct: decides && week?.status === "approved",
    },
  };
}

type Hours = Awaited<ReturnType<typeof hoursOfPeople>>;

const attendanceOf = (there: ReturnType<Hours["get"]>) => ({
  attendanceSeconds: there?.seconds ?? 0,
  plannedSeconds: there?.plannedSeconds ?? 0,
  overtimeSeconds: there?.overtimeSeconds ?? 0,
  openQuestions: there?.openQuestions ?? 0,
});

/** Everyone the reader may see, with where their week stands. */
export async function weeksOfPeople(
  who: HoursReach,
  input: { weekStart: string; departmentId?: string },
) {
  const { workspaceId } = who;
  const { weekStart } = input;
  const people = await peopleInReach(who, input);
  const userIds = people.map(({ id }) => id);
  const [settings, timezone, hours] = await Promise.all([
    loadPeopleSettings(db, workspaceId),
    getWorkspaceTimezone(workspaceId),
    hoursOfPeople({ workspaceId, userIds, days: daysOfWeek(weekStart) }),
  ]);
  const [logged, weeks] =
    userIds.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .select({
              userId: timeEntryTable.userId,
              seconds: sql<number>`coalesce(sum(${timeEntryTable.duration}), 0)::float8`,
            })
            .from(timeEntryTable)
            .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
            .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
            .where(
              and(
                inArray(timeEntryTable.userId, userIds),
                eq(projectTable.workspaceId, workspaceId),
                inWeek(weekStart, timezone),
              ),
            )
            .groupBy(timeEntryTable.userId),
          db
            .select({ week: timeWeekTable, by: decider })
            .from(timeWeekTable)
            .leftJoin(userTable, eq(userTable.id, timeWeekTable.decidedBy))
            .where(
              and(
                eq(timeWeekTable.workspaceId, workspaceId),
                eq(timeWeekTable.weekStart, weekStart),
                inArray(timeWeekTable.userId, userIds),
              ),
            ),
        ]);
  const secondsOf = new Map(logged.map((row) => [row.userId, row.seconds]));
  const weekOf = new Map(weeks.map((row) => [row.week.userId, row]));
  return {
    weekStart,
    signOff: settings.weekSignOff,
    attendanceOn: settings.attendance,
    people: people.map((person) => {
      const row = weekOf.get(person.id);
      return {
        person,
        week: row ? weekInfo(row.week, row.by?.id ? row.by : null) : null,
        seconds: secondsOf.get(person.id) ?? 0,
        ...attendanceOf(hours.get(person.id)),
        mayDecide: settings.weekSignOff && decidesHoursOf(who, person.id),
      };
    }),
  };
}

const MAX_WAITING = 200;

/** Weeks of any date that wait for this reader, the oldest first. */
export async function weeksWaiting(who: HoursReach) {
  const { workspaceId } = who;
  const people = (await peopleInReach(who, {})).filter(({ id }) =>
    decidesHoursOf(who, id),
  );
  const byId = new Map(people.map((person) => [person.id, person]));
  if (byId.size === 0) return { weeks: [] };
  const weeks = await db
    .select()
    .from(timeWeekTable)
    .where(
      and(
        eq(timeWeekTable.workspaceId, workspaceId),
        eq(timeWeekTable.status, "submitted"),
        inArray(timeWeekTable.userId, [...byId.keys()]),
      ),
    )
    .orderBy(asc(timeWeekTable.weekStart), desc(timeWeekTable.submittedAt))
    .limit(MAX_WAITING);
  const hours = new Map<string, Hours>();
  for (const weekStart of new Set(weeks.map((week) => week.weekStart))) {
    hours.set(
      weekStart,
      await hoursOfPeople({
        workspaceId,
        userIds: weeks
          .filter((week) => week.weekStart === weekStart)
          .map((week) => week.userId),
        days: daysOfWeek(weekStart),
      }),
    );
  }
  return {
    weeks: weeks.map((week) => ({
      person: byId.get(week.userId) as (typeof people)[number],
      weekStart: week.weekStart,
      week: weekInfo(week, null),
      ...attendanceOf(hours.get(week.weekStart)?.get(week.userId)),
    })),
  };
}
