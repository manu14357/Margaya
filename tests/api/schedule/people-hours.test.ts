import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import type {
  Calendars,
  ShiftHours,
  WorkCenterHours,
} from "../../../apps/api/src/calendar/service";
import { minutesIn } from "../../../apps/api/src/calendar/windows";
import { assignedWindows } from "../../../apps/api/src/schedule/people-hours";

// P5-10: a person put on a work center that has no hours that day counts for
// their own usual shift that day.

const MONDAY = "2026-03-02";
const SATURDAY = "2026-03-07";

const early: ShiftHours = {
  id: "early",
  siteId: null,
  name: "Early",
  start: "06:00",
  end: "14:00",
  breakMinutes: 30,
  days: [1, 2, 3, 4, 5, 6],
};
const weekdays = {
  start: "08:00",
  end: "16:00",
  breakMinutes: 0,
  days: [1, 2, 3, 4, 5],
};
const center = (hours = [weekdays]): WorkCenterHours => ({
  id: "wc",
  name: "Press",
  siteId: null,
  timezone: "UTC",
  alwaysOn: false,
  hours,
  closed: new Set(),
  from: "workspace" as WorkCenterHours["from"],
  shifts: [],
});
const calendars = {
  shifts: [early],
  siteHours: () => center(),
} as unknown as Calendars;
const plain = { shiftId: null, hours: null, overtime: false };
const minutes = (
  day: string,
  hours = [weekdays],
  own: string | null = "early",
  more: Partial<typeof plain> = {},
) =>
  minutesIn(
    assignedWindows(
      { day, ...plain, ...more },
      center(hours),
      calendars,
      [],
      own,
    ),
  );

describe("hours of a person put on a work center", () => {
  it("are the work center's own when it has hours that day", () => {
    expect(minutes(MONDAY)).toBe(8 * 60);
  });

  it("are their own shift's on a day the work center has none", () => {
    expect(minutes(SATURDAY)).toBe(7.5 * 60);
  });

  it("are their own shift's at a work center without any hours", () => {
    expect(minutes(MONDAY, [])).toBe(7.5 * 60);
  });

  it("are none without a shift of their own, unless it is overtime", () => {
    expect(minutes(SATURDAY, [weekdays], null)).toBe(0);
    expect(
      minutes(SATURDAY, [weekdays], null, { overtime: true }),
    ).toBeGreaterThan(0);
  });

  it("are none when their own shift doesn't run that day", () => {
    expect(minutes("2026-03-08", [weekdays])).toBe(0);
  });

  it("keep the assignment's own shift first", () => {
    const late: ShiftHours = {
      ...early,
      id: "late",
      start: "14:00",
      end: "18:00",
      breakMinutes: 0,
    };
    const both = { ...calendars, shifts: [early, late] } as Calendars;
    expect(
      minutesIn(
        assignedWindows(
          { day: SATURDAY, ...plain, shiftId: "late" },
          center(),
          both,
          [],
          "early",
        ),
      ),
    ).toBe(4 * 60);
  });
});
