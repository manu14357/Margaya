import { describe, expect, it } from "vitest";
import {
  formatDay,
  formatDueDay,
  formatWhen,
  fromLocalInput,
  isPastDue,
  toLocalInput,
  weekdayName,
} from "./datetime";

describe("maintenance datetime inputs", () => {
  it("round-trips an instant through the local input value", () => {
    const iso = "2026-12-09T14:30:00.000Z";
    const local = toLocalInput(iso);
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(fromLocalInput(local)).toBe(iso);
  });

  it("treats empty and invalid values as no time", () => {
    expect(toLocalInput(null)).toBe("");
    expect(toLocalInput("not a date")).toBe("");
    expect(fromLocalInput("")).toBeNull();
    expect(fromLocalInput("nope")).toBeNull();
  });
});

describe("maintenance date display", () => {
  const now = new Date(2026, 11, 9, 12);

  it("writes days the app's way, with the year only when not this one", () => {
    expect(formatDay("2026-12-09", "en-US", now)).toBe("Dec 9");
    expect(formatDay("2027-01-11", "en-US", now)).toBe("Jan 11, 2027");
    expect(formatDay(null, "en-US", now)).toBe("—");
    expect(formatDay("12/9/26", "en-US", now)).toBe("—");
  });

  it("adds the time to instants and never uses numeric dates", () => {
    const local = new Date(2026, 11, 9, 14, 5).toISOString();
    expect(formatWhen(local, "en-US", now)).toBe("Dec 9, 2:05 PM");
    const lastYear = new Date(2025, 2, 4, 9, 0).toISOString();
    expect(formatWhen(lastYear, "en-US", now)).toBe("Mar 4, 2025, 9:00 AM");
    expect(formatWhen(null, "en-US", now)).toBe("—");
  });

  it("shows a due instant as its day", () => {
    const due = new Date(2026, 11, 9).toISOString();
    expect(formatDueDay(due, "en-US", now)).toBe("Dec 9");
    expect(formatDueDay("nope", "en-US", now)).toBe("—");
  });

  it("is past due only once the due day is over", () => {
    expect(isPastDue(new Date(2026, 11, 8).toISOString(), now)).toBe(true);
    expect(isPastDue(new Date(2026, 11, 9).toISOString(), now)).toBe(false);
    expect(isPastDue(new Date(2026, 11, 10).toISOString(), now)).toBe(false);
    expect(isPastDue(null, now)).toBe(false);
  });

  it("names weekdays from Sunday = 0", () => {
    expect(weekdayName(0, "en-US")).toBe("Sun");
    expect(weekdayName(4, "en-US")).toBe("Thu");
  });
});
