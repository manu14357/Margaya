import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  attendanceEntryTable,
  memberProfileTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { assertDepartment, departmentTreeIds } from "../people/departments";
import { peopleOf } from "../people/members";
import { workProfiles } from "../people/service";
import { loadPeopleSettings } from "../people/settings";
import { listRecordHistory, MAX_HISTORY_PAGE } from "../record-event";
import type { CellValue } from "../task-export/encoders/cell";
import { daysOfWeek } from "../time-week/week";
import { daySpan, shiftDate } from "../utils/calendar-date";
import { getWorkspaceTimezone } from "../utils/timezone";
import {
  localDateString,
  localDateTimeParts,
  startOfLocalDayUtc,
  startOfNextLocalDayUtc,
} from "../utils/zoned-date";
import {
  attendanceDay,
  awayOn,
  dayHours,
  isForgotten,
  plannedSeconds,
  type Schedule,
  weekOvertime,
} from "./day";
import { needsReview, needsReviewSql } from "./entries";
import {
  decidesHoursOf,
  type HoursReach,
  seesHoursOf,
  visiblePeople,
} from "./reach";
import { loadSchedules } from "./schedule";
import {
  ATTENDANCE_EVENTS,
  ATTENDANCE_NOT_FOUND,
  ATTENDANCE_RECORD_TYPE,
  MAX_EXPORT_DAYS,
  MAX_EXPORT_ROWS,
  MAX_LIST_DAYS,
  MAX_LIST_ROWS,
} from "./types";

// Reading attendance: who is in now, the entries of some days, a week per
// person, one entry's history and the CSV. Everything is narrowed to the
// people the reader may see before it is read.

type Person = { id: string; name: string; image: string | null };
export type PeopleFilter = { userId?: string; departmentId?: string };

const editor = alias(userTable, "attendance_editor");
const reviewer = alias(userTable, "attendance_reviewer");

/** The people a list is about: visible to the reader, and the filter's. */
export async function peopleInReach(
  who: HoursReach,
  filter: PeopleFilter,
): Promise<Person[]> {
  let ids = visiblePeople(who);
  if (filter.userId) {
    ids = seesHoursOf(who, filter.userId) ? [filter.userId] : [];
  }
  const people = await peopleOf(db, who.workspaceId, ids ?? undefined);
  const named = people.map(({ id, name, image }) => ({ id, name, image }));
  if (!filter.departmentId) return named;
  await assertDepartment(db, who.workspaceId, filter.departmentId);
  const departments = new Set(
    await departmentTreeIds(db, who.workspaceId, filter.departmentId),
  );
  const profiles = await workProfiles(db, who.workspaceId, ids ?? undefined);
  return named.filter((person) => {
    const department = profiles.get(person.id)?.departmentId;
    return department ? departments.has(department) : false;
  });
}

async function readEntries(input: {
  workspaceId: string;
  userIds: readonly string[];
  /** Instants; left out, every day. */
  between?: { from: Date; until: Date };
  review?: boolean;
  withVoided: boolean;
  limit: number;
}) {
  if (input.userIds.length === 0) return [];
  return db
    .select({
      entry: attendanceEntryTable,
      editorName: editor.name,
      reviewerName: reviewer.name,
    })
    .from(attendanceEntryTable)
    .leftJoin(editor, eq(editor.id, attendanceEntryTable.editedBy))
    .leftJoin(reviewer, eq(reviewer.id, attendanceEntryTable.reviewedBy))
    .where(
      and(
        eq(attendanceEntryTable.workspaceId, input.workspaceId),
        inArray(attendanceEntryTable.userId, [...input.userIds]),
        input.between
          ? and(
              gte(attendanceEntryTable.clockIn, input.between.from),
              lt(attendanceEntryTable.clockIn, input.between.until),
            )
          : undefined,
        input.review ? needsReviewSql : undefined,
        input.withVoided ? undefined : isNull(attendanceEntryTable.voidedAt),
      ),
    )
    .orderBy(desc(attendanceEntryTable.clockIn), asc(attendanceEntryTable.id))
    .limit(input.limit);
}

/** The instants of some days, a day wider on each side for night shifts. */
const around = (from: string, to: string, timezone: string) => ({
  from: startOfLocalDayUtc(shiftDate(from, -1), timezone),
  until: startOfNextLocalDayUtc(shiftDate(to, 1), timezone),
});

function assertRange(from: string, to: string, days: number) {
  if (from > to) {
    throw new HTTPException(400, { message: "from must not be after to" });
  }
  if (daySpan(from, to) >= days) {
    throw new HTTPException(400, { message: `At most ${days} days at once` });
  }
}

export async function listAttendance(
  who: HoursReach,
  input: PeopleFilter & { from: string; to: string; review?: boolean },
) {
  assertRange(input.from, input.to, MAX_LIST_DAYS);
  const { workspaceId } = who;
  const now = new Date();
  const timezone = await getWorkspaceTimezone(workspaceId);
  const people = await peopleInReach(who, input);
  const byId = new Map(people.map((person) => [person.id, person]));
  const settings = await loadPeopleSettings(db, workspaceId);
  const rows = await readEntries({
    workspaceId,
    userIds: people.map(({ id }) => id),
    between: input.review ? undefined : around(input.from, input.to, timezone),
    review: input.review,
    withVoided: true,
    limit: MAX_LIST_ROWS + 1,
  });
  const schedules = await loadSchedules(db, {
    workspaceId,
    userIds: [...new Set(rows.map(({ entry }) => entry.userId))],
    from: input.from,
    to: input.to,
  });
  const entries = rows
    .slice(0, MAX_LIST_ROWS)
    .map(({ entry, editorName, reviewerName }) => {
      const schedule = schedules.get(entry.userId) as Schedule;
      const decides = decidesHoursOf(who, entry.userId);
      return {
        id: entry.id,
        person: byId.get(entry.userId) as Person,
        day: attendanceDay(entry.clockIn, schedule),
        timeZone: schedule.timezone,
        clockIn: entry.clockIn,
        clockOut: entry.clockOut,
        seconds: entry.clockOut
          ? Math.floor((+entry.clockOut - +entry.clockIn) / 1000)
          : null,
        note: entry.note,
        forgotten:
          entry.forgottenAt !== null ||
          (!entry.clockOut &&
            !entry.voidedAt &&
            isForgotten(entry.clockIn, now, settings.forgotClockOutHours)),
        editedAt: entry.editedAt,
        editedBy: entry.editedBy
          ? { id: entry.editedBy, name: editorName ?? "" }
          : null,
        reviewedBy: entry.reviewedBy
          ? { id: entry.reviewedBy, name: reviewerName ?? "" }
          : null,
        needsReview: needsReview(entry),
        voided: entry.voidedAt !== null,
        mayChange: decides || entry.userId === who.userId,
        mayDecide: decides,
      };
    })
    .filter(
      ({ day }) => input.review || (day >= input.from && day <= input.to),
    );
  return {
    from: input.from,
    to: input.to,
    entries,
    truncated: rows.length > MAX_LIST_ROWS,
  };
}

/** In, away, or not in: everyone the reader may see, as of now. */
export async function attendanceNow(who: HoursReach, filter: PeopleFilter) {
  const { workspaceId } = who;
  const now = new Date();
  const people = await peopleInReach(who, filter);
  const userIds = people.map(({ id }) => id);
  const [settings, timezone] = await Promise.all([
    loadPeopleSettings(db, workspaceId),
    getWorkspaceTimezone(workspaceId),
  ]);
  const workspaceDay = localDateString(now, timezone);
  const schedules = await loadSchedules(db, {
    workspaceId,
    userIds,
    from: shiftDate(workspaceDay, -1),
    to: shiftDate(workspaceDay, 1),
  });
  const recent = await readEntries({
    workspaceId,
    userIds,
    between: around(workspaceDay, workspaceDay, timezone),
    withVoided: false,
    limit: MAX_EXPORT_ROWS,
  });
  const open =
    userIds.length === 0
      ? []
      : await db
          .select()
          .from(attendanceEntryTable)
          .where(
            and(
              eq(attendanceEntryTable.workspaceId, workspaceId),
              inArray(attendanceEntryTable.userId, userIds),
              isNull(attendanceEntryTable.clockOut),
              isNull(attendanceEntryTable.voidedAt),
            ),
          );
  const openOf = new Map(open.map((entry) => [entry.userId, entry]));
  return {
    serverNow: now,
    people: people.map((person) => {
      const schedule = schedules.get(person.id) as Schedule;
      const day = attendanceDay(now, schedule);
      const own = recent
        .map(({ entry }) => entry)
        .filter((entry) => entry.userId === person.id);
      const mine = openOf.get(person.id);
      const forgotten =
        !!mine && isForgotten(mine.clockIn, now, settings.forgotClockOutHours);
      const [today] = dayHours({
        days: [day],
        entries: own.map((entry) => ({
          ...entry,
          forgotten: !entry.clockOut && forgotten,
        })),
        schedule,
        now,
      });
      const lastOut = own
        .filter((entry) => attendanceDay(entry.clockIn, schedule) === day)
        .flatMap((entry) => entry.clockOut ?? [])
        .sort((a, b) => +b - +a)[0];
      const away = awayOn(day, schedule);
      const state = mine
        ? forgotten
          ? ("forgotten" as const)
          : ("in" as const)
        : away?.hours === null
          ? ("away" as const)
          : lastOut
            ? ("out" as const)
            : plannedSeconds(day, schedule) > 0
              ? ("expected" as const)
              : ("off" as const);
      return {
        person,
        state,
        since: mine?.clockIn ?? null,
        lastOut: lastOut ?? null,
        seconds: today?.seconds ?? 0,
        timeZone: schedule.timezone,
        shift: schedule.shift && {
          name: schedule.shift.name,
          startTime: schedule.shift.startTime,
          endTime: schedule.shift.endTime,
        },
      };
    }),
  };
}

/** Hours, plan and overtime of these people on these days, read once. */
export async function hoursOfPeople(input: {
  workspaceId: string;
  userIds: readonly string[];
  days: readonly string[];
}) {
  const { workspaceId, userIds, days } = input;
  const now = new Date();
  const from = days[0] as string;
  const to = days.at(-1) as string;
  const [settings, timezone, schedules] = await Promise.all([
    loadPeopleSettings(db, workspaceId),
    getWorkspaceTimezone(workspaceId),
    loadSchedules(db, { workspaceId, userIds, from, to }),
  ]);
  const rows = await readEntries({
    workspaceId,
    userIds,
    between: around(from, to, timezone),
    withVoided: false,
    limit: MAX_EXPORT_ROWS,
  });
  const byPerson = new Map<string, (typeof rows)[number]["entry"][]>();
  for (const { entry } of rows) {
    byPerson.set(entry.userId, [...(byPerson.get(entry.userId) ?? []), entry]);
  }
  return new Map(
    userIds.map((userId) => {
      const schedule = schedules.get(userId) as Schedule;
      const entries = (byPerson.get(userId) ?? []).map((entry) => ({
        ...entry,
        day: attendanceDay(entry.clockIn, schedule),
        forgotten:
          !entry.clockOut &&
          isForgotten(entry.clockIn, now, settings.forgotClockOutHours),
      }));
      const hours = dayHours({ days, entries, schedule, now });
      const inWeek = entries.filter(({ day }) => day >= from && day <= to);
      const sum = (key: "seconds" | "plannedSeconds") =>
        hours.reduce((total, day) => total + day[key], 0);
      return [
        userId,
        {
          days: hours,
          seconds: sum("seconds"),
          plannedSeconds: sum("plannedSeconds"),
          overtimeSeconds: weekOvertime(hours, schedule),
          shiftName: schedule.shift?.name ?? null,
          /** Entries somebody still has to look at or to end. */
          openQuestions: inWeek.filter(
            (entry) => entry.forgotten || needsReview(entry),
          ).length,
        },
      ];
    }),
  );
}

export type PersonHours =
  Awaited<ReturnType<typeof hoursOfPeople>> extends Map<string, infer Hours>
    ? Hours
    : never;

export async function attendanceWeek(
  who: HoursReach,
  input: PeopleFilter & { weekStart: string },
) {
  const people = await peopleInReach(who, input);
  const hours = await hoursOfPeople({
    workspaceId: who.workspaceId,
    userIds: people.map(({ id }) => id),
    days: daysOfWeek(input.weekStart),
  });
  return {
    weekStart: input.weekStart,
    people: people.map((person) => ({
      person,
      ...(hours.get(person.id) as PersonHours),
    })),
  };
}

/** What happened to an entry: old times, new ones, who and why. */
export async function attendanceHistory(who: HoursReach, entryId: string) {
  const [entry] = await db
    .select({ userId: attendanceEntryTable.userId })
    .from(attendanceEntryTable)
    .where(
      and(
        eq(attendanceEntryTable.id, entryId),
        eq(attendanceEntryTable.workspaceId, who.workspaceId),
      ),
    )
    .limit(1);
  if (!entry || !seesHoursOf(who, entry.userId)) {
    throw new HTTPException(404, { message: ATTENDANCE_NOT_FOUND });
  }
  return recordHistory(who.workspaceId, ATTENDANCE_RECORD_TYPE, entryId);
}

/** A record's history, newest first, with the names of who did it. */
export async function recordHistory(
  workspaceId: string,
  recordType: string,
  recordId: string,
) {
  const { events } = await listRecordHistory({
    workspaceId,
    recordType,
    recordId,
    limit: MAX_HISTORY_PAGE,
  });
  return events.map(({ actor, changes, createdAt, ...row }) => {
    const { reason, ...rest } = (changes ?? {}) as Record<string, unknown>;
    return {
      ...row,
      at: createdAt,
      actor: actor && { id: actor.id, name: actor.name ?? "" },
      reason: typeof reason === "string" ? reason : null,
      changes: rest as Record<string, { from: unknown; to: unknown }>,
    };
  });
}

const pad = (value: number) => String(value).padStart(2, "0");
function localTime(at: Date | null, timezone: string) {
  if (!at) return "";
  const part = localDateTimeParts(at, timezone);
  return `${part.year}-${pad(part.month)}-${pad(part.day)} ${pad(part.hour)}:${pad(part.minute)}`;
}

/** The entries of some days as rows for a CSV; the first is its header. */
export async function exportAttendance(
  who: HoursReach,
  input: PeopleFilter & {
    from: string;
    to: string;
    /** Whose employee number the reader may see. */
    seesNumber: (personId: string) => boolean;
  },
): Promise<{ rows: CellValue[][]; truncated: boolean }> {
  assertRange(input.from, input.to, MAX_EXPORT_DAYS);
  const { workspaceId } = who;
  const people = await peopleInReach(who, input);
  const userIds = people.map(({ id }) => id);
  const names = new Map(people.map((person) => [person.id, person.name]));
  const timezone = await getWorkspaceTimezone(workspaceId);
  const found = await readEntries({
    workspaceId,
    userIds,
    between: around(input.from, input.to, timezone),
    withVoided: true,
    limit: MAX_EXPORT_ROWS + 1,
  });
  const schedules = await loadSchedules(db, { workspaceId, userIds, ...input });
  const numbers = new Map(
    (userIds.length === 0
      ? []
      : await db
          .select({
            userId: memberProfileTable.userId,
            number: memberProfileTable.employeeNumber,
          })
          .from(memberProfileTable)
          .where(
            and(
              eq(memberProfileTable.workspaceId, workspaceId),
              inArray(memberProfileTable.userId, userIds),
              sql`${memberProfileTable.employeeNumber} is not null`,
            ),
          )
    ).map((row) => [row.userId, row.number]),
  );
  const rows = found
    .slice(0, MAX_EXPORT_ROWS)
    .reverse()
    .map(({ entry, editorName }) => {
      const schedule = schedules.get(entry.userId) as Schedule;
      const day = attendanceDay(entry.clockIn, schedule);
      const cells: CellValue[] = [
        names.get(entry.userId) ?? "",
        input.seesNumber(entry.userId) ? (numbers.get(entry.userId) ?? "") : "",
        day,
        localTime(entry.clockIn, schedule.timezone),
        localTime(entry.clockOut, schedule.timezone),
        schedule.timezone,
        entry.clockOut
          ? Math.round((+entry.clockOut - +entry.clockIn) / 360) / 10_000
          : "",
        entry.note ?? "",
        editorName ?? "",
        needsReview(entry) ? "yes" : "",
        entry.voidedAt ? "yes" : "",
      ];
      return { day, cells };
    })
    .filter(({ day }) => day >= input.from && day <= input.to)
    .map(({ cells }) => cells);
  await publishEvent(ATTENDANCE_EVENTS.exported, {
    workspaceId,
    userId: who.userId,
    from: input.from,
    to: input.to,
    rows: rows.length,
  });
  return {
    truncated: found.length > MAX_EXPORT_ROWS,
    rows: [
      [
        "Name",
        "Employee number",
        "Day",
        "Clocked in",
        "Clocked out",
        "Time zone",
        "Hours",
        "Note",
        "Corrected by",
        "Needs review",
        "Taken out",
      ],
      ...rows,
    ],
  };
}
