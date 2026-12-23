import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { WorkCenterHours } from "../calendar/service";
import { addDays, clip, minutesIn, startOfDay } from "../calendar/windows";
import db from "../database";
import {
  departmentTable,
  processWorkCenterTable,
  siteCalendarTable,
  staffingAssignmentTable,
  workCenterTable,
} from "../database/schema";
import { peopleOf } from "../people/members";
import { isPeopleAppOn } from "../people/platform";
import { absencesBetween, workProfiles } from "../people/service";
import { loadSkillRules } from "../skill/gate";
import { missingSkills } from "../skill/rules";
import { assertPreflight } from "../utils/posting";
import { mondayOf } from "./capacity";
import { group } from "./group";
import { loadScheduleSettings } from "./load";
import {
  type Assignment,
  assignedWindows,
  loadAssignments,
  weekdayOf,
} from "./people-hours";
import { bookedBars, type PlanReader, placesIn } from "./plan-view";
import { publishScheduleChange } from "./platform";
import { requestReplan } from "./service";
import { staffingWarnings, WARNING_MESSAGES } from "./staffing-rules";

// Who works at which work center on which day. The plan counts on it when the
// workspace asks for people; the board shows it either way. It knows when
// somebody is away, never why.

const table = staffingAssignmentTable;
const bad = (message: string) => new HTTPException(400, { message });
const FULL_DAY = 8 * 60;

export const ASSIGNMENT_NOT_FOUND = "Assignment not found";

export type AssignmentInput = {
  userId: string;
  workCenterId: string;
  day: string;
  shiftId?: string | null;
  hours?: number | null;
  overtime?: boolean;
  note?: string | null;
};

type Draft = Pick<
  Assignment,
  "id" | "userId" | "workCenterId" | "day" | "shiftId" | "hours" | "overtime"
>;

const datesBetween = (from: string, to: string) => {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
};

/** Everything the board and its checks ask about people and places. */
async function loadBoard(
  workspaceId: string,
  input: { siteId?: string; from: string; to: string },
) {
  // Whole weeks, so a week's hours are known on its first day.
  const first = mondayOf(input.from);
  const last = addDays(mondayOf(input.to), 6);
  const places = await placesIn(workspaceId, {
    siteId: input.siteId,
    from: new Date(`${addDays(input.from, -1)}T00:00:00Z`),
    to: new Date(`${addDays(input.to, 2)}T00:00:00Z`),
  });
  const peopleOn = await isPeopleAppOn(workspaceId);
  const people = await peopleOf(db, workspaceId);
  const isPerson = new Set(people.map(({ id }) => id));
  const assignments = (
    await loadAssignments(db, { workspaceId, from: first, to: last })
  ).filter(({ userId }) => isPerson.has(userId));
  const processes = peopleOn
    ? await db
        .select({
          workCenterId: processWorkCenterTable.workCenterId,
          processId: processWorkCenterTable.processId,
        })
        .from(processWorkCenterTable)
        .innerJoin(
          workCenterTable,
          eq(workCenterTable.id, processWorkCenterTable.workCenterId),
        )
        .where(eq(workCenterTable.workspaceId, workspaceId))
    : [];
  return {
    ...places,
    people,
    assignments,
    profiles: peopleOn ? await workProfiles(db, workspaceId) : new Map(),
    away: group(
      await absencesBetween(db, { workspaceId, from: first, to: last }),
      ({ userId }) => userId,
    ),
    rules: peopleOn ? await loadSkillRules(db, workspaceId) : null,
    processes: group(processes, ({ workCenterId }) => workCenterId),
  };
}
type Board = Awaited<ReturnType<typeof loadBoard>>;

const isAwayOn = (board: Board, userId: string, day: string) =>
  (board.away.get(userId) ?? []).some(
    ({ from, to }) => from <= day && day <= to,
  );

/** Lacks what the place asks for, or what everything done there asks for. */
function isUnskilled(board: Board, assignment: Draft): boolean {
  const { rules } = board;
  if (!rules) return false;
  const { userId, workCenterId, day } = assignment;
  const lacks = (work: { workCenterId?: string; processId?: string }) =>
    missingSkills(rules, userId, work, day).some(
      ({ why }) => why !== "not_set_up",
    );
  const done = board.processes.get(workCenterId) ?? [];
  return (
    lacks({ workCenterId }) ||
    (done.length > 0 && done.every(({ processId }) => lacks({ processId })))
  );
}

/** Whether nobody works there on that day, in no shift and by no calendar. */
function isClosedOn(
  center: WorkCenterHours,
  assignment: Pick<Draft, "day" | "shiftId">,
  board: Pick<Board, "calendars">,
): boolean {
  if (center.alwaysOn) return false;
  if (center.closed.has(assignment.day)) return true;
  const shift = board.calendars.shifts.find(
    ({ id }) => id === assignment.shiftId,
  );
  const weekday = weekdayOf(assignment.day);
  return !(shift ? [shift] : center.hours).some(({ days }) =>
    days.includes(weekday),
  );
}

function warningsFor(board: Board, assignment: Draft) {
  const center = board.centers.get(assignment.workCenterId);
  if (!center) return [];
  const { userId, day } = assignment;
  const profile = board.profiles.get(userId);
  const monday = mondayOf(day);
  const minutes = (one: Draft) => {
    const place = board.centers.get(one.workCenterId);
    return place && !one.overtime
      ? minutesIn(
          assignedWindows(
            one,
            place,
            board.calendars,
            [],
            board.profiles.get(one.userId)?.shiftId ?? null,
          ),
        )
      : 0;
  };
  const others = board.assignments.filter(
    (one) => one.userId === userId && one.id !== assignment.id,
  );
  const all = [...others, assignment];
  const sum = (list: readonly Draft[]) =>
    list.reduce((total, one) => total + minutes(one), 0);
  const own = board.calendars.shifts.find(({ id }) => id === profile?.shiftId);
  return staffingWarnings({
    overtime: assignment.overtime,
    closed: isClosedOn(center, assignment, board),
    away: isAwayOn(board, userId, day),
    unskilled: isUnskilled(board, assignment),
    shiftId: assignment.shiftId,
    ownShiftId: own?.id ?? null,
    dayMinutes: sum(all.filter((one) => one.day === day)),
    weekMinutes: sum(all.filter((one) => mondayOf(one.day) === monday)),
    // The longest they may be there without anybody calling it overtime.
    usualDayMinutes: Math.max(
      FULL_DAY,
      own
        ? minutesIn(
            assignedWindows(
              { day, shiftId: own.id, hours: null, overtime: true },
              center,
              board.calendars,
              [],
            ),
          )
        : 0,
    ),
    usualWeekMinutes: profile?.weeklyHours
      ? Number(profile.weeklyHours) * 60
      : null,
  });
}

const shape = (board: Board, row: Assignment) => ({
  id: row.id,
  userId: row.userId,
  workCenterId: row.workCenterId,
  day: row.day,
  shiftId: row.shiftId,
  hours: row.hours === null ? null : Number(row.hours),
  overtime: row.overtime,
  note: row.note,
  warnings: warningsFor(board, row),
});

export async function readStaffing(
  reader: Pick<PlanReader, "workspaceId" | "hiddenProjectIds">,
  query: { siteId?: string; from: string; to: string },
) {
  const { workspaceId } = reader;
  const board = await loadBoard(workspaceId, query);
  const days = datesBetween(query.from, query.to);
  const booked = group(
    await bookedBars(
      reader,
      new Date(`${addDays(query.from, -1)}T00:00:00Z`),
      new Date(`${addDays(query.to, 2)}T00:00:00Z`),
    ),
    ({ workCenterId }) => workCenterId,
  );
  const departments = new Map(
    (
      await db
        .select({ id: departmentTable.id, name: departmentTable.name })
        .from(departmentTable)
        .where(eq(departmentTable.workspaceId, workspaceId))
    ).map(({ id, name }) => [id, name]),
  );
  const closed = board.calendars.closed(query.siteId ?? null);
  return {
    timeZone: board.timeZone,
    days: days.map((day) => ({ day, closed: closed.has(day) })),
    workCenters: [...board.centers].map(([id, center]) => ({
      id,
      name: center.name,
      site: board.siteOf(center.siteId),
      days: days.map((day) => {
        const start = startOfDay(day, center.timezone);
        const end = startOfDay(addDays(day, 1), center.timezone);
        const within = (windows: readonly { start: Date; end: Date }[]) =>
          Math.round(minutesIn(clip(windows, start, end)));
        return {
          day,
          openMinutes: within(board.windows.get(id) ?? []),
          bookedMinutes: within(booked.get(id) ?? []),
        };
      }),
    })),
    shifts: board.calendars.shifts
      .filter(
        ({ siteId }) => !query.siteId || !siteId || siteId === query.siteId,
      )
      .map(({ id, name, siteId, start, end, days: on }) => ({
        id,
        name,
        siteId,
        start,
        end,
        days: [...on],
      })),
    people: board.people.map(({ id, name, image }) => {
      const profile = board.profiles.get(id);
      return {
        id,
        name,
        image,
        departmentName: departments.get(profile?.departmentId ?? "") ?? null,
        shiftId: profile?.shiftId ?? null,
        workCenterId: profile?.workCenterId ?? null,
        away: (board.away.get(id) ?? [])
          .filter(({ from, to }) => from <= query.to && to >= query.from)
          .map(({ from, to, hours }) => ({ from, to, hours })),
      };
    }),
    assignments: board.assignments
      .filter(
        ({ day, workCenterId }) =>
          day >= query.from &&
          day <= query.to &&
          board.centers.has(workCenterId),
      )
      .map((row) => shape(board, row)),
  };
}

/** Whether a plan depends on the board at all. */
async function staffingCounts(workspaceId: string): Promise<boolean> {
  const { staffingRequired } = await loadScheduleSettings(db, workspaceId);
  if (staffingRequired) return true;
  const [site] = await db
    .select({ id: siteCalendarTable.siteId })
    .from(siteCalendarTable)
    .where(
      and(
        eq(siteCalendarTable.workspaceId, workspaceId),
        eq(siteCalendarTable.staffingRequired, true),
      ),
    )
    .limit(1);
  return site !== undefined;
}

async function announce(workspaceId: string, recordId: string) {
  await publishScheduleChange({
    workspaceId,
    recordType: "staffing",
    recordId,
  });
  if (await staffingCounts(workspaceId)) {
    await requestReplan(null, workspaceId, { reason: "people" });
  }
}

function checked(
  board: Board,
  draft: Draft,
  acknowledgedWarnings: readonly string[] | undefined,
) {
  const center = board.centers.get(draft.workCenterId);
  if (!center) throw bad("workCenterId: unknown or inactive work center");
  if (!board.people.some(({ id }) => id === draft.userId)) {
    throw bad("userId: not a person of this workspace");
  }
  const shift = board.calendars.shifts.find(({ id }) => id === draft.shiftId);
  if (draft.shiftId) {
    if (!shift) throw bad("shiftId: unknown or inactive shift");
    if (shift.siteId && shift.siteId !== center.siteId) {
      throw bad("shiftId: this shift belongs to another site");
    }
  }
  assertPreflight(
    warningsFor(board, draft).map((code) => ({
      code,
      severity: "warn" as const,
      message: WARNING_MESSAGES[code],
      target: { type: "person", id: draft.userId },
    })),
    acknowledgedWarnings,
  );
}

const alreadyThere = () =>
  new HTTPException(409, {
    message: "This person is already at this work center on that day.",
  });

/** The unique index answers for two people who do the same at once. */
async function unlessThere<Row>(write: () => Promise<Row>): Promise<Row> {
  try {
    return await write();
  } catch (error) {
    const raised = error as { code?: string; cause?: { code?: string } };
    if ((raised.cause?.code ?? raised.code) === "23505") throw alreadyThere();
    throw error;
  }
}

export async function createAssignment(
  workspaceId: string,
  userId: string,
  input: AssignmentInput,
  acknowledgedWarnings?: readonly string[],
) {
  const draft = {
    id: "",
    userId: input.userId,
    workCenterId: input.workCenterId,
    day: input.day,
    shiftId: input.shiftId ?? null,
    hours: input.hours == null ? null : String(input.hours),
    overtime: input.overtime ?? false,
  };
  const board = await loadBoard(workspaceId, {
    from: draft.day,
    to: draft.day,
  });
  // Said first: warning about hours of a double entry would only confuse.
  if (
    board.assignments.some(
      (one) =>
        one.userId === draft.userId &&
        one.workCenterId === draft.workCenterId &&
        one.day === draft.day &&
        one.shiftId === draft.shiftId,
    )
  ) {
    throw alreadyThere();
  }
  checked(board, draft, acknowledgedWarnings);
  const { id: _, ...values } = draft;
  const [row] = await unlessThere(() =>
    db
      .insert(table)
      .values({
        ...values,
        workspaceId,
        note: input.note || null,
        createdBy: userId,
      })
      .returning(),
  );
  if (!row) throw new HTTPException(500, { message: "Nothing was saved" });
  await announce(workspaceId, row.id);
  return shape(board, row);
}

async function loadAssignment(workspaceId: string, id: string) {
  const [row] = await db
    .select()
    .from(table)
    .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: ASSIGNMENT_NOT_FOUND });
  return row;
}

export async function updateAssignment(
  workspaceId: string,
  id: string,
  input: Partial<Omit<AssignmentInput, "userId">>,
  acknowledgedWarnings?: readonly string[],
) {
  const current = await loadAssignment(workspaceId, id);
  const { hours, note, ...rest } = input;
  const set = {
    ...rest,
    ...(hours !== undefined && {
      hours: hours === null ? null : String(hours),
    }),
    ...(note !== undefined && { note: note || null }),
  };
  const draft = { ...current, ...set };
  const board = await loadBoard(workspaceId, {
    from: draft.day,
    to: draft.day,
  });
  // A new note alone is no new decision.
  if (Object.keys(set).some((key) => key !== "note")) {
    checked(board, draft, acknowledgedWarnings);
  }
  const [row] = await unlessThere(() =>
    db
      .update(table)
      .set({ ...set, updatedAt: new Date() })
      .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
      .returning(),
  );
  if (!row) throw new HTTPException(404, { message: ASSIGNMENT_NOT_FOUND });
  await announce(workspaceId, id);
  return shape(board, row);
}

export async function deleteAssignment(workspaceId: string, id: string) {
  const gone = await db
    .delete(table)
    .where(and(eq(table.id, id), eq(table.workspaceId, workspaceId)))
    .returning({ id: table.id });
  if (gone.length === 0) {
    throw new HTTPException(404, { message: ASSIGNMENT_NOT_FOUND });
  }
  await announce(workspaceId, id);
}

/** Copies days one by one. What is there already stays as it is. */
export async function copyStaffing(
  workspaceId: string,
  userId: string,
  input: { from: string; to: string; days: number; siteId?: string },
): Promise<{ created: number; skipped: number }> {
  const { from, to, days } = input;
  const board = await loadBoard(workspaceId, {
    siteId: input.siteId,
    from: to,
    to: addDays(to, days - 1),
  });
  const source = await loadAssignments(db, {
    workspaceId,
    from,
    to: addDays(from, days - 1),
  });
  const shift = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const isPerson = new Set(board.people.map(({ id }) => id));
  const here = source.filter(({ workCenterId }) =>
    board.centers.has(workCenterId),
  );
  const copies = here.flatMap((one) => {
    const day = addDays(one.day, shift);
    const center = board.centers.get(one.workCenterId) as WorkCenterHours;
    const away = (board.away.get(one.userId) ?? []).some(
      (gone) => gone.hours === null && gone.from <= day && day <= gone.to,
    );
    if (
      away ||
      !isPerson.has(one.userId) ||
      (!one.overtime && center.closed.has(day))
    ) {
      return [];
    }
    return {
      workspaceId,
      userId: one.userId,
      workCenterId: one.workCenterId,
      day,
      shiftId: one.shiftId,
      hours: one.hours,
      overtime: one.overtime,
      note: one.note,
      createdBy: userId,
    };
  });
  const created =
    copies.length > 0
      ? await db
          .insert(table)
          .values(copies)
          .onConflictDoNothing()
          .returning({ id: table.id })
      : [];
  if (created.length > 0) await announce(workspaceId, workspaceId);
  return { created: created.length, skipped: here.length - created.length };
}
