import { describe, expect, it } from "vitest";
import {
  attendanceDay,
  dayHours,
  isForgotten,
  plannedSeconds,
  type Schedule,
  type WorkShift,
  weekOvertime,
} from "../../../apps/api/src/attendance/day";

const EARLY: WorkShift = {
  name: "Early",
  startTime: "06:00",
  endTime: "14:00",
  breakMinutes: 30,
  days: [1, 2, 3, 4, 5],
};
const NIGHT: WorkShift = {
  name: "Night",
  startTime: "22:00",
  endTime: "06:00",
  breakMinutes: 45,
  days: [1, 2, 3, 4, 5],
};
const MIDNIGHT: WorkShift = {
  ...EARLY,
  name: "Midnight",
  startTime: "00:00",
  endTime: "08:00",
};
const schedule = (over: Partial<Schedule> = {}): Schedule => ({
  timezone: "UTC",
  shift: EARLY,
  weeklyHours: 40,
  workingDays: [1, 2, 3, 4, 5],
  closed: new Set(),
  away: [],
  ...over,
});
const at = (value: string) => new Date(`${value}Z`);
const NOW = at("2026-03-06T12:00:00");
const HOUR = 3600;

// 2026-03-02 is a Monday.
const oneDay = (
  day: string,
  stretches: [string, string | null][],
  over: Partial<Schedule> = {},
  forgotten = false,
) => {
  const [hours] = dayHours({
    days: [day],
    entries: stretches.map(([from, to]) => ({
      clockIn: at(from),
      clockOut: to ? at(to) : null,
      forgotten,
    })),
    schedule: schedule(over),
    now: NOW,
  });
  if (!hours) throw new Error("day");
  return hours;
};

describe("the day a clock-in counts on", () => {
  it("is its own day in the person's time zone", () => {
    const place = { timezone: "Asia/Kolkata", shift: null };
    expect(attendanceDay(at("2026-03-02T18:29:00"), place)).toBe("2026-03-02");
    expect(attendanceDay(at("2026-03-02T18:30:00"), place)).toBe("2026-03-03");
  });

  it("is the evening before for the second half of a night shift", () => {
    const place = { timezone: "UTC", shift: NIGHT };
    expect(attendanceDay(at("2026-03-03T02:00:00"), place)).toBe("2026-03-02");
    expect(attendanceDay(at("2026-03-03T05:59:00"), place)).toBe("2026-03-02");
    expect(attendanceDay(at("2026-03-03T06:00:00"), place)).toBe("2026-03-03");
    // Friday's night ends on Saturday; nobody starts one on Sunday.
    expect(attendanceDay(at("2026-03-07T03:00:00"), place)).toBe("2026-03-06");
    expect(attendanceDay(at("2026-03-09T03:00:00"), place)).toBe("2026-03-09");
  });

  it("is the next day for somebody early for a shift at midnight", () => {
    const place = { timezone: "UTC", shift: MIDNIGHT };
    expect(attendanceDay(at("2026-03-02T22:00:00"), place)).toBe("2026-03-03");
    expect(attendanceDay(at("2026-03-02T21:59:00"), place)).toBe("2026-03-02");
    // No shift on Saturday.
    expect(attendanceDay(at("2026-03-06T23:40:00"), place)).toBe("2026-03-06");
  });
});

describe("planned hours", () => {
  it("are the shift without its break, on its days only", () => {
    expect(plannedSeconds("2026-03-02", schedule())).toBe(7.5 * HOUR);
    expect(plannedSeconds("2026-03-07", schedule())).toBe(0);
    expect(plannedSeconds("2026-03-02", schedule({ shift: NIGHT }))).toBe(
      7.25 * HOUR,
    );
  });

  it("are the week over its working days for people without a shift", () => {
    const none = schedule({ shift: null, weeklyHours: 36 });
    expect(plannedSeconds("2026-03-02", none)).toBe(7.2 * HOUR);
    expect(plannedSeconds("2026-03-08", none)).toBe(0);
    expect(
      plannedSeconds("2026-03-02", schedule({ shift: null, workingDays: [] })),
    ).toBe(0);
  });

  it("drop out on holidays and days away", () => {
    expect(
      plannedSeconds(
        "2026-03-02",
        schedule({ closed: new Set(["2026-03-02"]) }),
      ),
    ).toBe(0);
    const away = [{ from: "2026-03-02", to: "2026-03-03", hours: null }];
    expect(plannedSeconds("2026-03-03", schedule({ away }))).toBe(0);
    expect(plannedSeconds("2026-03-04", schedule({ away }))).toBe(7.5 * HOUR);
    const part = [{ from: "2026-03-02", to: "2026-03-02", hours: 3 }];
    expect(plannedSeconds("2026-03-02", schedule({ away: part }))).toBe(
      4.5 * HOUR,
    );
  });
});

describe("hours of a day", () => {
  it("take the break off and keep every second", () => {
    expect(
      oneDay("2026-03-02", [["2026-03-02T05:58:13", "2026-03-02T14:01:20"]]),
    ).toMatchObject({
      seconds: 8 * HOUR + 187 - 1800,
      breakSeconds: 1800,
      overtimeSeconds: 0,
    });
  });

  it("show a day's overtime only when it counts per day", () => {
    const long: [string, string][] = [
      ["2026-03-02T05:58:13", "2026-03-02T14:01:20"],
    ];
    expect(
      oneDay("2026-03-02", long, { overtimePer: "day" }).overtimeSeconds,
    ).toBe(187);
    expect(
      oneDay("2026-03-02", long, { overtimePer: "week" }).overtimeSeconds,
    ).toBe(0);
    // Without a shift, per day goes past the week spread over its days.
    const none = { shift: null, overtimePer: "day" as const };
    expect(
      oneDay(
        "2026-03-02",
        [["2026-03-02T08:00:00", "2026-03-02T18:00:00"]],
        none,
      ).overtimeSeconds,
    ).toBe(2 * HOUR);
  });

  it("take off only what is left of a break somebody clocked out for", () => {
    const hours = oneDay("2026-03-02", [
      ["2026-03-02T06:00:00", "2026-03-02T10:00:00"],
      ["2026-03-02T10:20:00", "2026-03-02T14:00:00"],
    ]);
    expect(hours.breakSeconds).toBe(600);
    expect(hours.seconds).toBe(7.5 * HOUR);
    expect(hours.overtimeSeconds).toBe(0);
  });

  it("take nothing off half a shift", () => {
    expect(
      oneDay("2026-03-02", [["2026-03-02T06:00:00", "2026-03-02T10:00:00"]]),
    ).toMatchObject({ seconds: 4 * HOUR, breakSeconds: 0 });
  });

  it("count an open entry up to now, a forgotten one not at all", () => {
    const open: [string, null][] = [["2026-03-06T09:00:00", null]];
    expect(oneDay("2026-03-06", open).seconds).toBe(3 * HOUR);
    expect(oneDay("2026-03-06", open, {}, true).seconds).toBe(0);
  });

  it("are all overtime on a day off, per day", () => {
    expect(
      oneDay("2026-03-07", [["2026-03-07T08:00:00", "2026-03-07T10:00:00"]], {
        overtimePer: "day",
      }).overtimeSeconds,
    ).toBe(2 * HOUR);
  });

  it("are as long as the night really was when the clock changes", () => {
    // Berlin goes to summer time on 2026-03-29: 22:00 to 06:00 is 7 hours.
    const berlin = { timezone: "Europe/Berlin", shift: NIGHT };
    expect(
      oneDay(
        "2026-03-28",
        [["2026-03-28T21:00:00", "2026-03-29T04:00:00"]],
        berlin,
      ).seconds,
    ).toBe(7 * HOUR - 45 * 60);
  });
});

describe("overtime of a week", () => {
  const days = (seconds: number[], planned: number) =>
    seconds.map((value, index) => ({
      day: `2026-03-0${index + 2}`,
      seconds: value * HOUR,
      breakSeconds: 0,
      plannedSeconds: planned * HOUR,
      overtimeSeconds: Math.max(0, value - planned) * HOUR,
      closed: false,
      away: null,
    }));

  it("adds up day by day when it counts per day", () => {
    expect(weekOvertime(days([10, 6, 8], 8), { overtimePer: "day" })).toBe(
      2 * HOUR,
    );
  });

  it("compares the whole week by default (P5-8)", () => {
    expect(weekOvertime(days([10, 6, 8], 8), {})).toBe(0);
    expect(weekOvertime(days([10, 6, 8], 8), { overtimePer: "week" })).toBe(0);
    expect(weekOvertime(days([10, 8, 8], 8), { overtimePer: "week" })).toBe(
      2 * HOUR,
    );
  });
});

it("calls an entry forgotten only past the limit", () => {
  expect(isForgotten(at("2026-03-06T00:00:00"), NOW, 12)).toBe(false);
  expect(isForgotten(at("2026-03-05T23:59:59"), NOW, 12)).toBe(true);
});
