import { and, eq, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import db from "../database";
import {
  peopleSettingsTable,
  projectTable,
  taskTable,
  timeEntryTable,
  timeWeekTable,
} from "../database/schema";
import { notifySystem } from "../notification/system";
import { peopleOf } from "../people/members";
import { managerOf } from "../people/service";
import { HOURLY_JOB_HOLD_MS, withJobLease } from "../scheduler/leader-lock";
import { shiftDate } from "../utils/calendar-date";
import { memberIdsWith } from "../utils/member-ids-with";
import {
  getWorkspaceTimezone,
  localDateTimeParts,
  todayInTimezone,
} from "../utils/timezone";
import { workspaceAppEnabledCondition } from "../workspace-app/gate";
import { utc } from "./actions";
import { TIME_WEEK_EVENTS, type TimeWeekEvent } from "./types";
import { mondayOf, weekRange } from "./week";

// Who hears about a week: a person's manager when it is handed in (or
// whoever may approve weeks when they have none), the person when it is
// decided on, and once a week the people whose last one isn't in yet.

export const WEEK_NOTICES = {
  submitted: "time_week_submitted",
  approved: "time_week_approved",
  returned: "time_week_returned",
  reminder: "time_week_reminder",
} as const;

export const REMINDER_LEASE = "time-week-reminders";
const LEASE_MS = 10 * 60 * 1000;
const FROM_HOUR = 8;

type Notice = {
  userId: string;
  type: (typeof WEEK_NOTICES)[keyof typeof WEEK_NOTICES];
  title: string;
  content: string;
  actorId: string | null;
  week: Pick<TimeWeekEvent, "workspaceId" | "personId" | "weekStart"> & {
    personName?: string;
  };
};

const tell = ({ week, ...notice }: Notice) =>
  notifySystem({
    ...notice,
    eventData: { ...week },
    resourceId: week.workspaceId,
    resourceType: "workspace",
  });

/** Who looks at a person's week; never the person. */
async function decidersOf(workspaceId: string, personId: string) {
  const managerId = await managerOf(db, workspaceId, personId);
  if (managerId && managerId !== personId) return [managerId];
  const holders = await memberIdsWith(workspaceId, { time_week: ["approve"] });
  const people = await peopleOf(db, workspaceId, holders);
  return people.map(({ id }) => id).filter((id) => id !== personId);
}

export async function tellAboutWeek(
  name: string,
  event: TimeWeekEvent,
): Promise<void> {
  const { workspaceId, personId, weekStart, userId } = event;
  const week = { workspaceId, personId, weekStart };
  if (name === TIME_WEEK_EVENTS.submitted) {
    const [person] = await peopleOf(db, workspaceId, [personId]);
    const personName = person?.name ?? "";
    for (const reader of await decidersOf(workspaceId, personId)) {
      await tell({
        userId: reader,
        type: WEEK_NOTICES.submitted,
        // English fallbacks for email and digests; the web renders the type.
        title: `${personName} handed in a week`,
        content: `The week of ${weekStart} waits for your approval.`,
        actorId: userId,
        week: { ...week, personName },
      });
    }
    return;
  }
  // An owner who signs off their own week needs no notice about it.
  if (userId === personId) return;
  const approved = name === TIME_WEEK_EVENTS.approved;
  const returned =
    name === TIME_WEEK_EVENTS.returned || name === TIME_WEEK_EVENTS.reopened;
  if (!approved && !returned) return;
  await tell({
    userId: personId,
    type: approved ? WEEK_NOTICES.approved : WEEK_NOTICES.returned,
    title: approved ? "Your week was approved" : "Your week came back to you",
    content: approved
      ? `The week of ${weekStart} is approved.`
      : `Look at the reason, change the week of ${weekStart} and hand it in again.`,
    actorId: userId,
    week,
  });
}

/** One workspace's reminder for last week, sent once. */
async function remindWorkspace(workspaceId: string, now: Date) {
  const timezone = await getWorkspaceTimezone(workspaceId);
  if (localDateTimeParts(now, timezone).hour < FROM_HOUR) return 0;
  const weekStart = shiftDate(mondayOf(todayInTimezone(timezone, now)), -7);
  const claimed = await db
    .update(peopleSettingsTable)
    .set({ weekReminderFor: weekStart })
    .where(
      and(
        eq(peopleSettingsTable.workspaceId, workspaceId),
        or(
          isNull(peopleSettingsTable.weekReminderFor),
          sql`${peopleSettingsTable.weekReminderFor} < ${weekStart}::date`,
        ),
      ),
    )
    .returning({ id: peopleSettingsTable.workspaceId });
  if (claimed.length === 0) return 0;
  const range = weekRange(weekStart, timezone);
  const late = await db
    .selectDistinct({ userId: timeEntryTable.userId })
    .from(timeEntryTable)
    .innerJoin(taskTable, eq(taskTable.id, timeEntryTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(projectTable.workspaceId, workspaceId),
        sql`${timeEntryTable.startTime} >= ${utc(range.from)}`,
        sql`${timeEntryTable.startTime} < ${utc(range.until)}`,
        notExists(
          db
            .select({ id: timeWeekTable.id })
            .from(timeWeekTable)
            .where(
              and(
                eq(timeWeekTable.workspaceId, workspaceId),
                eq(timeWeekTable.userId, timeEntryTable.userId),
                eq(timeWeekTable.weekStart, weekStart),
                inArray(timeWeekTable.status, ["submitted", "approved"]),
              ),
            ),
        ),
      ),
    );
  const people = await peopleOf(
    db,
    workspaceId,
    late.flatMap((row) => row.userId ?? []),
  );
  for (const person of people) {
    await tell({
      userId: person.id,
      type: WEEK_NOTICES.reminder,
      title: "Hand in last week's hours",
      content: `The week of ${weekStart} isn't handed in yet.`,
      actorId: null,
      week: { workspaceId, personId: person.id, weekStart },
    });
  }
  return people.length;
}

export async function remindAboutWeeks(now: Date) {
  const outcome = { degraded: false, reminded: 0 };
  const workspaces = await db
    .select({ id: peopleSettingsTable.workspaceId })
    .from(peopleSettingsTable)
    .where(
      and(
        eq(peopleSettingsTable.weekSignOff, true),
        workspaceAppEnabledCondition("people", peopleSettingsTable.workspaceId),
      ),
    );
  for (const { id } of workspaces) {
    try {
      outcome.reminded += await remindWorkspace(id, now);
    } catch (error) {
      outcome.degraded = true;
      console.error("time weeks: failed to remind", error);
    }
  }
  return outcome;
}

/** The scheduler entry: one bounded pass on one instance at a time. */
export function runWeekReminders(now: Date = new Date()) {
  return withJobLease(
    REMINDER_LEASE,
    () => remindAboutWeeks(now),
    () => ({ degraded: false, reminded: 0 }),
    { leaseMs: LEASE_MS, holdMs: HOURLY_JOB_HOLD_MS },
  );
}
