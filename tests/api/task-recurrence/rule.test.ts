import { describe, expect, it } from "vitest";
import {
  completionOccurrence,
  isWorkingDay,
  nextOnCompletion,
  nextScheduledRun,
  nextWorkingDay,
  occurrenceAfter,
  type RecurrencePattern,
  scheduledOccurrence,
  scheduledTarget,
  shiftInstantByDays,
  type WorkCalendar,
  weekdayOf,
  withinLimits,
} from "../../../apps/api/src/task-recurrence/rule";

/** An occurrence that lands on its own date. */
const on = (date: string) => ({ date, landsOn: date });

function pattern(overrides: Partial<RecurrencePattern>): RecurrencePattern {
  return {
    frequency: "daily",
    interval: 1,
    weekdays: null,
    monthDay: null,
    anchorDate: "2026-10-20",
    endDate: null,
    maxOccurrences: null,
    occurrenceCount: 1,
    ...overrides,
  };
}

describe("occurrenceAfter", () => {
  it("steps daily by the interval from the anchor", () => {
    expect(occurrenceAfter(pattern({}), "2026-10-20")).toBe("2026-10-21");
    const everyThird = pattern({ interval: 3 });
    expect(occurrenceAfter(everyThird, "2026-10-20")).toBe("2026-10-23");
    expect(occurrenceAfter(everyThird, "2026-10-24")).toBe("2026-10-26");
  });

  it("finds the next chosen weekday", () => {
    // 2026-10-20 is a Tuesday.
    expect(weekdayOf("2026-10-20")).toBe(2);
    const monWed = pattern({ frequency: "weekly", weekdays: [1, 3] });
    expect(occurrenceAfter(monWed, "2026-10-20")).toBe("2026-10-21");
    expect(occurrenceAfter(monWed, "2026-10-21")).toBe("2026-10-26");
  });

  it("defaults a weekly repeat to the anchor's weekday", () => {
    const weekly = pattern({ frequency: "weekly" });
    expect(occurrenceAfter(weekly, "2026-10-20")).toBe("2026-10-27");
  });

  it("skips off weeks for a biweekly repeat", () => {
    const biweekly = pattern({
      frequency: "weekly",
      interval: 2,
      weekdays: [2, 4],
    });
    expect(occurrenceAfter(biweekly, "2026-10-20")).toBe("2026-10-22");
    // The week of 2026-10-25 is off; the next is the week of 2026-11-01.
    expect(occurrenceAfter(biweekly, "2026-10-22")).toBe("2026-11-03");
  });

  it("clamps a monthly day to short months and keeps the chosen day", () => {
    const monthly = pattern({
      frequency: "monthly",
      monthDay: 31,
      anchorDate: "2026-01-31",
    });
    expect(occurrenceAfter(monthly, "2026-01-31")).toBe("2026-02-28");
    // After moving to the clamped date, the 31st comes back.
    expect(
      occurrenceAfter({ ...monthly, anchorDate: "2026-02-28" }, "2026-02-28"),
    ).toBe("2026-03-31");
  });

  it("uses a monthly day later in the anchor's month", () => {
    const monthly = pattern({ frequency: "monthly", monthDay: 25 });
    expect(occurrenceAfter(monthly, "2026-10-20")).toBe("2026-10-25");
    const earlier = pattern({ frequency: "monthly", monthDay: 5 });
    expect(occurrenceAfter(earlier, "2026-10-20")).toBe("2026-11-05");
  });

  it("repeats yearly and handles leap days", () => {
    const yearly = pattern({
      frequency: "yearly",
      anchorDate: "2028-02-29",
      monthDay: 29,
    });
    expect(occurrenceAfter(yearly, "2028-02-29")).toBe("2029-02-28");
    expect(
      occurrenceAfter({ ...yearly, anchorDate: "2031-02-28" }, "2031-02-28"),
    ).toBe("2032-02-29");
  });
});

describe("limits", () => {
  it("stops at the count, the first task included", () => {
    expect(
      withinLimits(pattern({ maxOccurrences: 3, occurrenceCount: 2 }), "x"),
    ).toBe(true);
    expect(
      withinLimits(pattern({ maxOccurrences: 3, occurrenceCount: 3 }), "x"),
    ).toBe(false);
  });

  it("stops after the end date (inclusive)", () => {
    const ending = pattern({ endDate: "2026-10-21" });
    expect(nextScheduledRun(ending)).toBe("2026-10-21");
    expect(nextScheduledRun({ ...ending, anchorDate: "2026-10-21" })).toBe(
      null,
    );
  });
});

describe("nextOnCompletion", () => {
  it("never creates an instance that is overdue already", () => {
    const daily = pattern({ anchorDate: "2026-10-15" });
    expect(nextOnCompletion(daily, "2026-10-20")).toBe("2026-10-21");
  });

  it("counts from the anchor when completed early", () => {
    const weekly = pattern({ frequency: "weekly", anchorDate: "2026-10-27" });
    expect(nextOnCompletion(weekly, "2026-10-20")).toBe("2026-11-03");
  });
});

describe("scheduledTarget", () => {
  it("collapses missed runs into the latest one due", () => {
    const daily = pattern({ anchorDate: "2026-10-10" });
    expect(scheduledTarget(daily, on("2026-10-11"), "2026-10-20")).toEqual(
      on("2026-10-20"),
    );
    expect(scheduledTarget(daily, on("2026-10-11"), "2026-10-11")).toEqual(
      on("2026-10-11"),
    );
  });

  it("never passes the end date", () => {
    const daily = pattern({ anchorDate: "2026-10-10", endDate: "2026-10-14" });
    expect(scheduledTarget(daily, on("2026-10-11"), "2026-10-20")).toEqual(
      on("2026-10-14"),
    );
  });
});

describe("a weekday of the month", () => {
  // October 2026 starts on a Thursday; its Tuesdays are 6, 13, 20 and 27.
  const nth = (monthWeek: number, monthWeekday: number, anchorDate: string) =>
    pattern({ frequency: "monthly", monthWeek, monthWeekday, anchorDate });

  it.each([
    [1, 2, "2026-10-06"],
    [2, 2, "2026-10-13"],
    [3, 2, "2026-10-20"],
    [4, 2, "2026-10-27"],
    [-1, 2, "2026-10-27"],
    [1, 4, "2026-10-01"],
    [-1, 5, "2026-10-30"],
    [-1, 6, "2026-10-31"],
    [1, 0, "2026-10-04"],
  ])("finds week %i of weekday %i", (week, weekday, expected) => {
    expect(
      occurrenceAfter(nth(week, weekday, "2026-09-01"), "2026-09-30"),
    ).toBe(expected);
  });

  it("moves month by month, whatever day the task sits on", () => {
    const secondTuesday = nth(2, 2, "2026-10-13");
    expect(occurrenceAfter(secondTuesday, "2026-10-13")).toBe("2026-11-10");
    expect(occurrenceAfter(secondTuesday, "2026-11-10")).toBe("2026-12-08");
    // A task dated the 3rd still gets this month's 2nd Tuesday next.
    expect(occurrenceAfter(nth(2, 2, "2026-10-03"), "2026-10-03")).toBe(
      "2026-10-13",
    );
  });

  it("counts every second month from the anchor", () => {
    const everyOther = { ...nth(-1, 5, "2026-10-30"), interval: 2 };
    expect(occurrenceAfter(everyOther, "2026-10-30")).toBe("2026-12-25");
    expect(occurrenceAfter(everyOther, "2026-12-25")).toBe("2027-02-26");
  });

  it("takes a leap day as the last weekday of February", () => {
    const lastTuesday = nth(-1, 2, "2028-01-25");
    expect(occurrenceAfter(lastTuesday, "2028-01-25")).toBe("2028-02-29");
    expect(occurrenceAfter(lastTuesday, "2028-02-29")).toBe("2028-03-28");
  });

  it("repeats yearly in the anchor's month", () => {
    const yearly = { ...nth(2, 2, "2026-10-13"), frequency: "yearly" as const };
    expect(occurrenceAfter(yearly, "2026-10-13")).toBe("2027-10-12");
    expect(occurrenceAfter(yearly, "2027-10-12")).toBe("2028-10-10");
  });

  it("ignores a week without its weekday", () => {
    const plain = pattern({
      frequency: "monthly",
      monthWeek: 2,
      monthWeekday: null,
      monthDay: 5,
      anchorDate: "2026-10-05",
    });
    expect(occurrenceAfter(plain, "2026-10-05")).toBe("2026-11-05");
  });
});

describe("skipping non-working days", () => {
  const week: WorkCalendar = { workingDays: [1, 2, 3, 4, 5], holidays: [] };
  const skipping = (overrides: Partial<RecurrencePattern>) =>
    pattern({ skipNonWorkingDays: true, ...overrides });

  it("knows working days and holidays", () => {
    const calendar = { ...week, holidays: ["2026-12-25"] };
    expect(isWorkingDay("2026-10-23", calendar)).toBe(true);
    expect(isWorkingDay("2026-10-24", calendar)).toBe(false);
    expect(isWorkingDay("2026-12-25", calendar)).toBe(false);
    expect(nextWorkingDay("2026-10-23", calendar)).toBe("2026-10-23");
    expect(nextWorkingDay("2026-10-24", calendar)).toBe("2026-10-26");
    // Friday the 25th is a holiday, then the weekend.
    expect(nextWorkingDay("2026-12-25", calendar)).toBe("2026-12-28");
  });

  it("leaves a date alone when no day ever works", () => {
    expect(
      nextWorkingDay("2026-10-24", { workingDays: [], holidays: [] }),
    ).toBe("2026-10-24");
  });

  it("lands a weekend occurrence on Monday and keeps the pattern's date", () => {
    // 2026-08-15 is a Saturday.
    const monthly = skipping({
      frequency: "monthly",
      monthDay: 15,
      anchorDate: "2026-07-15",
    });
    expect(scheduledOccurrence(monthly, week)).toEqual({
      date: "2026-08-15",
      landsOn: "2026-08-17",
    });
    // The next one counts from the 15th, not from the Monday it moved to.
    expect(
      scheduledOccurrence(
        { ...monthly, anchorDate: "2026-08-15", movedDays: 2 },
        week,
      ),
    ).toEqual(on("2026-09-15"));
  });

  it("never lands two occurrences on one day", () => {
    // Friday the 23rd: Saturday's occurrence lands on Monday the 26th.
    const daily = skipping({ anchorDate: "2026-10-23" });
    expect(scheduledOccurrence(daily, week)).toEqual({
      date: "2026-10-24",
      landsOn: "2026-10-26",
    });
    // Sunday's and Monday's own occurrences would land there again.
    expect(
      scheduledOccurrence(
        { ...daily, anchorDate: "2026-10-24", movedDays: 2 },
        week,
      ),
    ).toEqual(on("2026-10-27"));
  });

  it("moves past a holiday", () => {
    const daily = skipping({ anchorDate: "2026-12-24" });
    expect(nextScheduledRun(daily, { ...week, holidays: ["2026-12-25"] })).toBe(
      "2026-12-28",
    );
  });

  it("follows the workspace's own week", () => {
    // Sunday to Thursday: Friday's occurrence lands on Sunday.
    const daily = skipping({ anchorDate: "2026-10-22" });
    expect(
      nextScheduledRun(daily, { workingDays: [0, 1, 2, 3, 4], holidays: [] }),
    ).toBe("2026-10-25");
  });

  it("still creates an occurrence that moved past today", () => {
    const monthly = skipping({
      frequency: "monthly",
      monthDay: 15,
      anchorDate: "2026-07-15",
    });
    // Completed on Sunday the 16th: Saturday's occurrence lands tomorrow.
    expect(completionOccurrence(monthly, "2026-08-16", week)).toEqual({
      date: "2026-08-15",
      landsOn: "2026-08-17",
    });
    // Completed on the Monday it landed on: the next one is September's.
    expect(nextOnCompletion(monthly, "2026-08-17", week)).toBe("2026-09-15");
  });

  it("collapses missed runs by the day they land on", () => {
    const daily = skipping({ anchorDate: "2026-10-23" });
    const due = { date: "2026-10-24", landsOn: "2026-10-26" };
    expect(scheduledTarget(daily, due, "2026-10-26", week)).toEqual(due);
    expect(scheduledTarget(daily, due, "2026-10-28", week)).toEqual(
      on("2026-10-28"),
    );
    // Saturday the 31st has not landed yet on Sunday.
    expect(scheduledTarget(daily, due, "2026-11-01", week)).toEqual(
      on("2026-10-30"),
    );
  });

  it("ends by the day an occurrence lands on", () => {
    const daily = skipping({ anchorDate: "2026-10-23", endDate: "2026-10-25" });
    expect(nextScheduledRun(daily, week)).toBe(null);
    expect(nextScheduledRun({ ...daily, endDate: "2026-10-26" }, week)).toBe(
      "2026-10-26",
    );
  });

  it("starts again after a holiday is added on the current day", () => {
    // The instance sits on Monday the 26th, which became a holiday.
    const daily = skipping({ anchorDate: "2026-10-24", movedDays: 2 });
    expect(
      scheduledOccurrence(daily, { ...week, holidays: ["2026-10-26"] }),
    ).toEqual({ date: "2026-10-25", landsOn: "2026-10-27" });
  });

  it("moves nothing when the rule does not skip, or has no calendar", () => {
    const daily = pattern({ anchorDate: "2026-10-23" });
    expect(nextScheduledRun(daily, week)).toBe("2026-10-24");
    expect(nextScheduledRun(skipping({ anchorDate: "2026-10-23" }))).toBe(
      "2026-10-24",
    );
  });
});

describe("shiftInstantByDays", () => {
  it("keeps local midnight across a DST change", () => {
    // 2026-03-08 is the US spring-forward day.
    const due = new Date("2026-03-07T08:00:00.000Z"); // 00:00 in Los Angeles
    const shifted = shiftInstantByDays(due, 2, "America/Los_Angeles");
    expect(shifted.toISOString()).toBe("2026-03-09T07:00:00.000Z");
  });

  it("moves by whole days in UTC", () => {
    const due = new Date("2026-10-20T15:30:00.000Z");
    expect(shiftInstantByDays(due, 7, "UTC").toISOString()).toBe(
      "2026-10-27T15:30:00.000Z",
    );
  });
});
