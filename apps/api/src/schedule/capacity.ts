import type { WorkCenterHours } from "../calendar/service";
import {
  addDays,
  clip,
  joinWindows,
  minutesIn,
  startOfDay,
  subtractWindows,
  type WorkWindow,
} from "../calendar/windows";
import db from "../database";
import { absencesBetween, workProfiles } from "../people/service";
import { loadClosures } from "./closures";
import { group } from "./group";
import { loadScheduleSettings } from "./load";
import { assignedWindows, loadAssignments, weekdayOf } from "./people-hours";
import { bookedBars, type PlanReader, placesIn } from "./plan-view";

// Hours there are against hours booked, per work center and week.

/** The Monday of a day's week. */
export const mondayOf = (day: string) =>
  addDays(day, -((weekdayOf(day) + 6) % 7));

const within = (windows: readonly WorkWindow[], from: Date, to: Date) =>
  Math.round(minutesIn(clip(windows, from, to)));

export async function readCapacity(
  reader: Pick<PlanReader, "workspaceId" | "hiddenProjectIds">,
  query: { siteId?: string; from: string; weeks: number },
) {
  const { workspaceId } = reader;
  const first = mondayOf(query.from);
  const days = Array.from({ length: query.weeks }, (_, week) =>
    addDays(first, week * 7),
  );
  const end = addDays(first, query.weeks * 7);
  // A day more on both sides: sites keep their own clocks.
  const from = new Date(`${addDays(first, -1)}T00:00:00Z`);
  const to = new Date(`${addDays(end, 1)}T00:00:00Z`);
  const places = await placesIn(workspaceId, {
    siteId: query.siteId,
    from,
    to,
  });
  const [settings, closures, booked, assignments, absences, profiles] =
    await Promise.all([
      loadScheduleSettings(db, workspaceId),
      loadClosures(db, {
        workspaceId,
        now: Date.now(),
        horizon: Math.max(to.getTime(), Date.now() + 1),
      }),
      bookedBars(reader, from, to),
      loadAssignments(db, {
        workspaceId,
        from: addDays(first, -1),
        to: addDays(end, 1),
      }),
      absencesBetween(db, {
        workspaceId,
        from: addDays(first, -1),
        to: addDays(end, 1),
      }),
      workProfiles(db, workspaceId),
    ]);
  const bars = group(booked, ({ workCenterId }) => workCenterId);
  const staffed = group(assignments, ({ workCenterId }) => workCenterId);
  const away = group(absences, ({ userId }) => userId);

  const cellsOf = (id: string, center: WorkCenterHours) => {
    const closed = joinWindows(
      (closures.get(id) ?? []).map((one) => ({
        start: new Date(one.start),
        end: new Date(one.end),
      })),
    );
    const open = subtractWindows(places.windows.get(id) ?? [], closed);
    const work = bars.get(id) ?? [];
    const people = (staffed.get(id) ?? []).map((assignment) => ({
      day: assignment.day,
      minutes: minutesIn(
        assignedWindows(
          assignment,
          center,
          places.calendars,
          away.get(assignment.userId) ?? [],
          profiles.get(assignment.userId)?.shiftId ?? null,
        ),
      ),
    }));
    return days.map((week) => {
      const start = startOfDay(week, center.timezone);
      const stop = startOfDay(addDays(week, 7), center.timezone);
      const here = people.filter(
        ({ day }) => day >= week && day < addDays(week, 7),
      );
      return {
        week,
        availableMinutes: within(open, start, stop),
        bookedMinutes: within(work, start, stop),
        staffedMinutes:
          here.length > 0
            ? Math.round(here.reduce((sum, { minutes }) => sum + minutes, 0))
            : null,
      };
    });
  };
  const site = query.siteId
    ? places.calendars.sites.get(query.siteId)
    : undefined;
  return {
    timeZone: places.timeZone,
    staffingRequired: site?.staffingRequired ?? settings.staffingRequired,
    weeks: days.map((start) => ({ start, end: addDays(start, 6) })),
    workCenters: [...places.centers].map(([id, center]) => ({
      id,
      name: center.name,
      site: places.siteOf(center.siteId),
      cells: cellsOf(id, center),
    })),
  };
}
