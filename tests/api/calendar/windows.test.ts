import { describe, expect, it } from "vitest";
import {
  addDays,
  type HoursPattern,
  localDay,
  minutesIn,
  openWindows,
  startOfDay,
  subtractWindows,
  weekMinutes,
} from "../../../apps/api/src/calendar/windows";
import { zonedTimeToUtc } from "../../../apps/api/src/utils/zoned-date";

const WEEKDAYS = [1, 2, 3, 4, 5];
const pattern = (overrides: Partial<HoursPattern> = {}): HoursPattern => ({
  timezone: "UTC",
  alwaysOn: false,
  hours: [{ start: "08:00", end: "16:00", breakMinutes: 0, days: WEEKDAYS }],
  closed: new Set(),
  ...overrides,
});
const at = (text: string) => new Date(text);
const show = (windows: { start: Date; end: Date }[]) =>
  windows.map(
    ({ start, end }) =>
      `${start.toISOString().slice(0, 16)} ${end.toISOString().slice(0, 16)}`,
  );
const open = (hours: HoursPattern, from: string, to: string) =>
  openWindows(hours, at(`${from}:00Z`), at(`${to}:00Z`));

describe("openWindows", () => {
  it("opens on working days only, in the zone's own time", () => {
    // 2026-07-03 is a Friday.
    expect(
      show(
        open(
          pattern({ timezone: "Asia/Kolkata" }),
          "2026-07-03T00:00",
          "2026-07-07T00:00",
        ),
      ),
    ).toEqual([
      "2026-07-03T02:30 2026-07-03T10:30",
      "2026-07-06T02:30 2026-07-06T10:30",
    ]);
  });

  it("cuts what reaches over the stretch asked for", () => {
    expect(
      show(open(pattern(), "2026-07-01T10:00", "2026-07-02T09:00")),
    ).toEqual([
      "2026-07-01T10:00 2026-07-01T16:00",
      "2026-07-02T08:00 2026-07-02T09:00",
    ]);
  });

  it("carries a night shift into the next day, and keeps its start day", () => {
    const nights = pattern({
      hours: [{ start: "22:00", end: "06:00", breakMinutes: 0, days: [5] }],
    });
    expect(show(open(nights, "2026-07-04T00:00", "2026-07-12T00:00"))).toEqual([
      "2026-07-04T00:00 2026-07-04T06:00",
      "2026-07-10T22:00 2026-07-11T06:00",
    ]);
    // A holiday takes the shift that starts on it, not the one before.
    const closed = pattern({
      ...nights,
      closed: new Set(["2026-07-11", "2026-07-03"]),
    });
    expect(show(open(closed, "2026-07-04T00:00", "2026-07-12T00:00"))).toEqual([
      "2026-07-10T22:00 2026-07-11T06:00",
    ]);
  });

  it("has a short night in spring and a long one in autumn", () => {
    const nights = pattern({
      timezone: "Europe/Berlin",
      hours: [{ start: "22:00", end: "06:00", breakMinutes: 0, days: [6] }],
    });
    const minutes = (from: string, to: string) =>
      minutesIn(open(nights, from, to));
    // The clock goes 02:00 → 03:00 on 29 March, 03:00 → 02:00 on 25 October.
    expect(minutes("2026-03-28T00:00", "2026-03-30T00:00")).toBe(420);
    expect(minutes("2026-10-24T00:00", "2026-10-26T00:00")).toBe(540);
    expect(minutes("2026-07-04T00:00", "2026-07-06T00:00")).toBe(480);
  });

  it("keeps the local hours on both sides of a clock change", () => {
    expect(
      show(
        open(
          pattern({ timezone: "America/New_York" }),
          "2026-03-06T00:00",
          "2026-03-10T00:00",
        ),
      ),
    ).toEqual([
      "2026-03-06T13:00 2026-03-06T21:00",
      "2026-03-09T12:00 2026-03-09T20:00",
    ]);
  });

  it("starts a skipped time at the moment the clock jumps to", () => {
    const early = pattern({
      timezone: "Europe/Berlin",
      hours: [{ start: "02:30", end: "05:00", breakMinutes: 0, days: [0] }],
    });
    expect(show(open(early, "2026-03-29T00:00", "2026-03-30T00:00"))).toEqual([
      "2026-03-29T01:00 2026-03-29T03:00",
    ]);
  });

  it("agrees with the zone helper on every day of a year", () => {
    const wrong: string[] = [];
    for (const timezone of [
      "Europe/Berlin",
      "America/St_Johns",
      "Africa/Casablanca",
      "Australia/Lord_Howe",
    ]) {
      for (let day = "2026-01-01"; day < "2027-01-01"; day = addDays(day, 1)) {
        const [year, month, date] = day.split("-").map(Number);
        const weekday = at(`${day}T00:00:00Z`).getUTCDay();
        const [window] = openWindows(
          pattern({
            timezone,
            hours: [
              {
                start: "04:30",
                end: "09:00",
                breakMinutes: 0,
                days: [weekday],
              },
            ],
          }),
          startOfDay(day, timezone),
          startOfDay(addDays(day, 1), timezone),
        );
        const expected = zonedTimeToUtc(
          {
            year: year as number,
            month: month as number,
            day: date as number,
            hour: 4,
            minute: 30,
            second: 0,
          },
          timezone,
        );
        if (
          +(window?.start ?? 0) !== +expected ||
          localDay(startOfDay(day, timezone), timezone) !== day
        ) {
          wrong.push(`${timezone} ${day}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 30_000);

  it("takes the break out of the middle and joins shifts that overlap", () => {
    const two = pattern({
      hours: [
        { start: "06:00", end: "14:30", breakMinutes: 30, days: [1] },
        { start: "14:00", end: "22:00", breakMinutes: 0, days: [1] },
      ],
    });
    expect(show(open(two, "2026-07-06T00:00", "2026-07-07T00:00"))).toEqual([
      "2026-07-06T06:00 2026-07-06T10:00",
      "2026-07-06T10:30 2026-07-06T22:00",
    ]);
  });

  it("never closes what is always on", () => {
    const always = pattern({ alwaysOn: true, closed: new Set(["2026-07-06"]) });
    expect(
      minutesIn(open(always, "2026-07-06T00:00", "2026-07-07T00:00")),
    ).toBe(1440);
  });
});

describe("the small helpers", () => {
  it("counts an ordinary week", () => {
    expect(weekMinutes(pattern({ timezone: "Europe/Berlin" }))).toBe(2400);
    expect(weekMinutes(pattern({ alwaysOn: true }))).toBe(10080);
    expect(
      weekMinutes(
        pattern({
          hours: [
            { start: "22:00", end: "06:00", breakMinutes: 60, days: [0, 6] },
          ],
        }),
      ),
    ).toBe(840);
  });

  it("cuts pieces out of windows", () => {
    const span = (start: string, end: string) => ({
      start: at(`2026-07-06T${start}Z`),
      end: at(`2026-07-06T${end}Z`),
    });
    expect(
      show(
        subtractWindows(
          [span("08:00", "12:00"), span("13:00", "17:00")],
          [span("07:00", "09:00"), span("10:00", "14:00")],
        ),
      ),
    ).toEqual([
      "2026-07-06T09:00 2026-07-06T10:00",
      "2026-07-06T14:00 2026-07-06T17:00",
    ]);
  });
});
