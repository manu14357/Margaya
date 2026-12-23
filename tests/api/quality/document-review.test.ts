import { describe, expect, it } from "vitest";
import { reviewDueOn } from "../../../apps/api/src/controlled-document/rules";

describe("controlled document periodic review", () => {
  const day = (text: string) => new Date(`${text}T10:00:00Z`);

  it("falls the interval after the revision took effect", () => {
    expect(reviewDueOn(12, day("2026-03-15"), null)).toBe("2027-03-15");
  });

  it("counts from the last review when it is later", () => {
    expect(reviewDueOn(6, day("2026-01-10"), day("2026-05-02"))).toBe(
      "2026-11-02",
    );
    expect(reviewDueOn(6, day("2026-05-02"), day("2026-01-10"))).toBe(
      "2026-11-02",
    );
  });

  it("keeps the 31st on the last day of a shorter month", () => {
    expect(reviewDueOn(1, day("2026-01-31"), null)).toBe("2026-02-28");
  });

  it("has no due day without an interval or a revision in force", () => {
    expect(reviewDueOn(null, day("2026-01-31"), null)).toBeNull();
    expect(reviewDueOn(12, null, day("2026-01-31"))).toBeNull();
  });
});
