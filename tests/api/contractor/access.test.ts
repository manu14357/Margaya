import { describe, expect, it } from "vitest";
import {
  accessCovers,
  contractorWarnings,
  onSiteToday,
} from "../../../apps/api/src/contractor/service";

// Who may be on site on a day, and what to look at twice on an order.

const open = { accessFrom: null, accessUntil: null };
const december = { accessFrom: "2026-12-01", accessUntil: "2026-12-31" };

describe("access dates", () => {
  it("let a contractor in any day without dates", () => {
    expect(accessCovers(open, "2026-01-01")).toBe(true);
  });

  it("count the first and the last day", () => {
    expect(accessCovers(december, "2026-11-30")).toBe(false);
    expect(accessCovers(december, "2026-12-01")).toBe(true);
    expect(accessCovers(december, "2026-12-31")).toBe(true);
    expect(accessCovers(december, "2027-01-01")).toBe(false);
  });

  it("leave an open end open", () => {
    expect(
      accessCovers(
        { accessFrom: "2026-12-10", accessUntil: null },
        "2030-01-01",
      ),
    ).toBe(true);
    expect(
      accessCovers(
        { accessFrom: null, accessUntil: "2026-12-10" },
        "2020-01-01",
      ),
    ).toBe(true);
  });
});

describe("on site today", () => {
  it("needs an active contractor let in today", () => {
    expect(onSiteToday({ ...december, active: true }, "2026-12-12")).toBe(true);
    expect(onSiteToday({ ...december, active: false }, "2026-12-12")).toBe(
      false,
    );
    expect(onSiteToday({ ...december, active: true }, "2027-01-02")).toBe(
      false,
    );
  });
});

describe("warnings on an order or a job", () => {
  it("are empty for an active contractor let in today and on the day", () => {
    expect(
      contractorWarnings(
        { ...december, active: true },
        "2026-12-12",
        "2026-12-20",
      ),
    ).toEqual([]);
  });

  it("name an inactive contractor and missing access", () => {
    expect(
      contractorWarnings({ ...december, active: false }, "2027-01-05", null),
    ).toEqual(["inactive", "no_access_today"]);
  });

  it("warn about the planned day only when it differs from today", () => {
    expect(
      contractorWarnings(
        { ...december, active: true },
        "2026-12-12",
        "2027-01-03",
      ),
    ).toEqual(["no_access_planned"]);
    expect(
      contractorWarnings(
        { ...december, active: true },
        "2027-01-03",
        "2027-01-03",
      ),
    ).toEqual(["no_access_today"]);
  });
});
