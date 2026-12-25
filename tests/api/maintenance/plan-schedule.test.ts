import { describe, expect, it } from "vitest";
import {
  dueOccurrences,
  initialAnchor,
  landingAfter,
  planProblem,
  ruleChanges,
} from "../../../apps/api/src/maintenance/plan-schedule";

const weekdays = { workingDays: [1, 2, 3, 4, 5], holidays: [] as string[] };
const allDays = {
  workingDays: [0, 1, 2, 3, 4, 5, 6],
  holidays: [] as string[],
};

const plan = (over: Partial<Parameters<typeof dueOccurrences>[0]> = {}) => ({
  frequency: "weekly" as const,
  interval: 1,
  weekdays: [] as number[],
  skipNonWorkingDays: false,
  anchorDate: "2026-12-07",
  nextDueDate: "2026-12-07",
  leadDays: 0,
  ...over,
});

describe("plan anchors", () => {
  it("starts one interval from today unless a start date is given", () => {
    const rule = {
      frequency: "weekly" as const,
      interval: 2,
      weekdays: [],
      skipNonWorkingDays: false,
    };
    expect(initialAnchor(rule, "2026-12-07")).toBe("2026-12-21");
    expect(initialAnchor(rule, "2026-12-07", "2026-12-08")).toBe("2026-12-08");
  });

  it("moves a start date to the first weekday the plan is for", () => {
    const rule = {
      frequency: "weekly" as const,
      interval: 1,
      weekdays: [2, 5],
      skipNonWorkingDays: false,
    };
    // Thursday to Friday, Saturday to Tuesday; a Tuesday stays.
    expect(initialAnchor(rule, "2026-12-07", "2026-12-24")).toBe("2026-12-25");
    expect(initialAnchor(rule, "2026-12-07", "2026-12-26")).toBe("2026-12-29");
    expect(initialAnchor(rule, "2026-12-07", "2026-12-29")).toBe("2026-12-29");
  });

  it("quarterly is every three months", () => {
    const rule = {
      frequency: "quarterly" as const,
      interval: 1,
      weekdays: [],
      skipNonWorkingDays: false,
    };
    expect(initialAnchor(rule, "2026-12-07")).toBe("2027-03-07");
  });
});

describe("due occurrences", () => {
  it("creates nothing before the lead days reach the occurrence", () => {
    expect(dueOccurrences(plan(), "2026-12-06", allDays)).toEqual({
      days: [],
      nextDueDate: "2026-12-07",
    });
    expect(
      dueOccurrences(plan({ leadDays: 1 }), "2026-12-06", allDays).days,
    ).toEqual(["2026-12-07"]);
  });

  it("catches up every missed occurrence once, and moves past them", () => {
    const result = dueOccurrences(plan(), "2026-12-22", allDays);
    expect(result).toEqual({
      days: ["2026-12-07", "2026-12-14", "2026-12-21"],
      nextDueDate: "2026-12-28",
    });
    // Running again from the stored next date creates nothing twice.
    expect(
      dueOccurrences(
        plan({ nextDueDate: result.nextDueDate }),
        "2026-12-22",
        allDays,
      ).days,
    ).toEqual([]);
  });

  it("comes back to the 31st after a short month", () => {
    const monthly = plan({
      frequency: "monthly",
      anchorDate: "2027-01-31",
      nextDueDate: "2027-01-31",
    });
    expect(dueOccurrences(monthly, "2027-05-31", allDays).days).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
    const quarterly = { ...monthly, frequency: "quarterly" as const };
    expect(landingAfter(quarterly, "2027-04-30", allDays)).toBe("2027-07-31");
  });

  it("respects the per-run limit", () => {
    const result = dueOccurrences(
      plan({ frequency: "daily" }),
      "2027-01-31",
      allDays,
      5,
    );
    expect(result.days).toHaveLength(5);
    expect(result.nextDueDate).toBe("2026-12-12");
  });

  it("moves occurrences off non-working days without doubling them", () => {
    const daily = plan({
      frequency: "daily",
      skipNonWorkingDays: true,
      anchorDate: "2026-12-11",
      nextDueDate: "2026-12-11",
    });
    const result = dueOccurrences(daily, "2026-12-14", weekdays);
    expect(result.days).toEqual(["2026-12-11", "2026-12-14"]);
    expect(landingAfter(daily, "2026-12-11", weekdays)).toBe("2026-12-14");
  });

  it("stops without a next date when nothing is due", () => {
    expect(
      dueOccurrences(plan({ nextDueDate: null }), "2027-01-01", allDays),
    ).toEqual({
      days: [],
      nextDueDate: null,
    });
  });
});

describe("plan checks", () => {
  it("offline plans need a duration; weekdays are for weekly plans", () => {
    expect(
      planProblem({
        takesOffline: true,
        estimatedMinutes: null,
        frequency: "weekly",
        weekdays: [],
      }),
    ).not.toBeNull();
    expect(
      planProblem({
        takesOffline: true,
        estimatedMinutes: 30,
        frequency: "weekly",
        weekdays: [1],
      }),
    ).toBeNull();
    expect(
      planProblem({
        takesOffline: false,
        estimatedMinutes: null,
        frequency: "monthly",
        weekdays: [1],
      }),
    ).not.toBeNull();
  });
});

describe("which edits change the rhythm", () => {
  const before = plan({ frequency: "weekly", weekdays: [1, 3] });

  it("sees no change when a form sends the same rule again", () => {
    expect(
      ruleChanges(before, { ...before, weekdays: [3, 1] }, before.anchorDate),
    ).toEqual([]);
  });

  it("names every part that really differs", () => {
    expect(
      ruleChanges(
        before,
        { ...before, interval: 2, weekdays: [1], skipNonWorkingDays: true },
        "2026-12-09",
      ),
    ).toEqual(["interval", "weekdays", "skipNonWorkingDays", "startDate"]);
    expect(
      ruleChanges(before, { ...before, frequency: "monthly", weekdays: [] }),
    ).toEqual(["frequency", "weekdays"]);
  });
});
