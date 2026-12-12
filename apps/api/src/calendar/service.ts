import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  scheduleSettingsTable,
  shiftTable,
  siteCalendarTable,
  siteTable,
  workCenterShiftTable,
  workCenterTable,
  workspaceHolidayTable,
  workspaceTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { PEOPLE_APP_KEY } from "../people/types";
import type { HoursSource } from "../schedule/codes";
import { resolveTimezone } from "../utils/zoned-date";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import {
  type DayHours,
  type HoursPattern,
  openWindows,
  type WorkWindow,
} from "./windows";

// When work can happen: holidays, site calendars, work center shifts and
// people's absences in one place. Anything that asks "how many hours" or
// "when does it end" goes through here.

export type { WorkWindow } from "./windows";

/** The workspace's clock and the hours that hold where nothing else does. */
export type WorkspaceHours = {
  timezone: string;
  workingDays: number[];
  dayStart: string;
  dayEnd: string;
};

export type SiteHours = {
  id: string;
  name: string;
  /** The workspace's when the site has none. */
  timezone: string;
  /** Null: as the workspace. */
  workingDays: number[] | null;
  dayStart: string | null;
  dayEnd: string | null;
  staffingRequired: boolean | null;
};

export type ShiftHours = DayHours & {
  id: string;
  siteId: string | null;
  name: string;
};

/** A work center's hours, where they come from and what they are. */
export type WorkCenterHours = HoursPattern & {
  id: string;
  name: string;
  siteId: string | null;
  from: HoursSource;
  /** The shifts behind the hours; empty when they come from a calendar. */
  shifts: ShiftHours[];
};

export type Calendars = {
  workspace: WorkspaceHours;
  sites: Map<string, SiteHours>;
  /** Every shift in use; none while the People app is off. */
  shifts: ShiftHours[];
  /** Days off of the workspace, and of the workspace and one site. */
  closed(siteId: string | null): ReadonlySet<string>;
  /** The hours of a place no work center is named for. */
  siteHours(siteId: string | null): Omit<WorkCenterHours, "id" | "name">;
};

/** Everything the calendars of a workspace say, read once. */
export async function loadCalendars(
  executor: Executor,
  workspaceId: string,
): Promise<Calendars> {
  const [workspace] = await executor
    .select({
      timezone: workspaceTable.timezone,
      workingDays: workspaceTable.workingDays,
      holidays: workspaceTable.holidays,
    })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const [settings] = await executor
    .select({
      dayStart: scheduleSettingsTable.dayStart,
      dayEnd: scheduleSettingsTable.dayEnd,
    })
    .from(scheduleSettingsTable)
    .where(eq(scheduleSettingsTable.workspaceId, workspaceId))
    .limit(1);
  const timezone = resolveTimezone(workspace?.timezone);
  const siteRows = await executor
    .select({
      id: siteTable.id,
      name: siteTable.name,
      timezone: siteTable.timezone,
      workingDays: siteCalendarTable.workingDays,
      dayStart: siteCalendarTable.dayStart,
      dayEnd: siteCalendarTable.dayEnd,
      staffingRequired: siteCalendarTable.staffingRequired,
    })
    .from(siteTable)
    .leftJoin(siteCalendarTable, eq(siteCalendarTable.siteId, siteTable.id))
    .where(eq(siteTable.workspaceId, workspaceId))
    .orderBy(asc(siteTable.name), asc(siteTable.id));
  const holidays = await executor
    .select({
      siteId: workspaceHolidayTable.siteId,
      day: workspaceHolidayTable.day,
    })
    .from(workspaceHolidayTable)
    .where(eq(workspaceHolidayTable.workspaceId, workspaceId));
  const shifts = (await isWorkspaceAppEnabled(workspaceId, PEOPLE_APP_KEY))
    ? await executor
        .select({
          id: shiftTable.id,
          siteId: shiftTable.siteId,
          name: shiftTable.name,
          start: shiftTable.startTime,
          end: shiftTable.endTime,
          breakMinutes: shiftTable.breakMinutes,
          days: shiftTable.days,
        })
        .from(shiftTable)
        .where(
          and(
            eq(shiftTable.workspaceId, workspaceId),
            eq(shiftTable.active, true),
          ),
        )
        .orderBy(asc(shiftTable.startTime), asc(shiftTable.id))
    : [];

  const hours: WorkspaceHours = {
    timezone,
    workingDays: workspace?.workingDays ?? [1, 2, 3, 4, 5],
    dayStart: settings?.dayStart ?? "08:00",
    dayEnd: settings?.dayEnd ?? "16:00",
  };
  const sites = new Map(
    siteRows.map((site) => [
      site.id,
      {
        ...site,
        timezone: site.timezone ? resolveTimezone(site.timezone) : timezone,
      },
    ]),
  );
  // Both say the same; days set before they had names are only in the list.
  const everywhere = new Set(workspace?.holidays ?? []);
  for (const row of holidays) if (!row.siteId) everywhere.add(row.day);
  const perSite = new Map<string, ReadonlySet<string>>();
  for (const { siteId } of holidays) {
    if (!siteId || perSite.has(siteId)) continue;
    const own = holidays.filter((row) => row.siteId === siteId);
    perSite.set(siteId, new Set([...everywhere, ...own.map((row) => row.day)]));
  }
  const closed = (siteId: string | null): ReadonlySet<string> =>
    (siteId && perSite.get(siteId)) || everywhere;

  return {
    workspace: hours,
    sites,
    shifts,
    closed,
    siteHours(siteId) {
      const site = siteId ? sites.get(siteId) : undefined;
      const common = {
        siteId: site?.id ?? null,
        timezone: site?.timezone ?? timezone,
        alwaysOn: false,
        closed: closed(siteId),
      };
      const here = shifts.filter(
        (shift) => shift.siteId === null || shift.siteId === siteId,
      );
      if (here.length > 0) {
        return { ...common, from: "site_shifts", shifts: here, hours: here };
      }
      const own = site && (site.workingDays || site.dayStart || site.dayEnd);
      return {
        ...common,
        from: own ? "site_calendar" : "workspace",
        shifts: [],
        hours: [
          {
            start: site?.dayStart ?? hours.dayStart,
            end: site?.dayEnd ?? hours.dayEnd,
            breakMinutes: 0,
            days: site?.workingDays ?? hours.workingDays,
          },
        ],
      };
    },
  };
}

/**
 * Each work center's hours by the first of these that says something: always
 * on, its own shifts, its site's shifts, its site's calendar, the workspace.
 */
export async function workCenterHours(
  executor: Executor,
  input: {
    workspaceId: string;
    /** Left out: every one of the workspace. */
    workCenterIds?: readonly string[];
    calendars?: Calendars;
  },
): Promise<Map<string, WorkCenterHours>> {
  const { workspaceId, workCenterIds } = input;
  if (workCenterIds?.length === 0) return new Map();
  const calendars =
    input.calendars ?? (await loadCalendars(executor, workspaceId));
  const centers = await executor
    .select({
      id: workCenterTable.id,
      name: workCenterTable.name,
      siteId: workCenterTable.siteId,
      alwaysOn: workCenterTable.alwaysOn,
    })
    .from(workCenterTable)
    .where(
      and(
        eq(workCenterTable.workspaceId, workspaceId),
        workCenterIds
          ? inArray(workCenterTable.id, [...workCenterIds])
          : undefined,
      ),
    )
    .orderBy(asc(workCenterTable.name), asc(workCenterTable.id));
  const links = await executor
    .select({
      workCenterId: workCenterShiftTable.workCenterId,
      shiftId: workCenterShiftTable.shiftId,
    })
    .from(workCenterShiftTable)
    .where(eq(workCenterShiftTable.workspaceId, workspaceId));
  const places = new Map<string | null, Omit<WorkCenterHours, "id" | "name">>();
  const placeOf = (siteId: string | null) => {
    const known = places.get(siteId) ?? calendars.siteHours(siteId);
    places.set(siteId, known);
    return known;
  };
  return new Map(
    centers.map(({ alwaysOn, ...center }) => {
      const place = placeOf(center.siteId);
      if (alwaysOn) {
        return [
          center.id,
          {
            ...place,
            ...center,
            alwaysOn,
            from: "always_on",
            hours: [],
            shifts: [],
          },
        ];
      }
      const chosen = new Set(
        links
          .filter((link) => link.workCenterId === center.id)
          .map((link) => link.shiftId),
      );
      const own = calendars.shifts.filter((shift) => chosen.has(shift.id));
      return [
        center.id,
        own.length > 0
          ? { ...place, ...center, from: "own_shifts", hours: own, shifts: own }
          : { ...place, ...center },
      ];
    }),
  );
}

/**
 * The holidays of the workspace, and of the site when one is named,
 * YYYY-MM-DD. Weekends aren't in it: which weekdays are worked depends on
 * the shift or calendar.
 */
export async function closedDays(
  executor: Executor,
  input: {
    workspaceId: string;
    siteId?: string | null;
    from: string;
    to: string;
  },
): Promise<Set<string>> {
  const { workspaceId, siteId, from, to } = input;
  const [workspace] = await executor
    .select({ holidays: workspaceTable.holidays })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  const rows = await executor
    .select({ day: workspaceHolidayTable.day })
    .from(workspaceHolidayTable)
    .where(
      and(
        eq(workspaceHolidayTable.workspaceId, workspaceId),
        siteId
          ? or(
              isNull(workspaceHolidayTable.siteId),
              eq(workspaceHolidayTable.siteId, siteId),
            )
          : isNull(workspaceHolidayTable.siteId),
      ),
    );
  return new Set(
    [...(workspace?.holidays ?? []), ...rows.map((row) => row.day)]
      .filter((day) => day >= from && day <= to)
      .sort(),
  );
}

/**
 * The windows each work center is open in, sorted, never overlapping. A work
 * center's own shifts, else its site's calendar, else the workspace's
 * working hours; closed days removed. Correct over a clock change.
 */
export async function workCenterWindows(
  executor: Executor,
  input: {
    workspaceId: string;
    workCenterIds: readonly string[];
    from: Date;
    to: Date;
  },
): Promise<Map<string, WorkWindow[]>> {
  const hours = await workCenterHours(executor, input);
  return windowsOf(hours, input.from, input.to);
}

/** The same for hours already read. Equal hours are worked out once. */
export function windowsOf(
  hours: ReadonlyMap<string, WorkCenterHours>,
  from: Date,
  to: Date,
): Map<string, WorkWindow[]> {
  const known = new Map<string, WorkWindow[]>();
  return new Map(
    [...hours].map(([id, center]) => {
      const key = JSON.stringify([
        center.alwaysOn,
        center.timezone,
        center.siteId,
        center.hours.map((h) => [h.start, h.end, h.breakMinutes, h.days]),
      ]);
      const windows = known.get(key) ?? openWindows(center, from, to);
      known.set(key, windows);
      return [id, windows];
    }),
  );
}
