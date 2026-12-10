import { describe, expect, it } from "vitest";
import {
  amountForSeconds,
  currencyDecimals,
  isIsoDate,
  isKnownCurrency,
  isLocked,
  type LabourPosting,
  memberRoles,
  rangesOverlap,
  rateOn,
  resolvePersonRate,
  samePosting,
} from "../../../apps/api/src/costing/money";

const rate = (
  id: string,
  rateMinor: number,
  validFrom: string,
  validTo: string | null = null,
) => ({
  id,
  rateMinor,
  validFrom,
  validTo,
});

describe("amountForSeconds", () => {
  it("prices whole hours exactly", () => {
    expect(amountForSeconds(3600, 5000)).toBe(5000);
    expect(amountForSeconds(5400, 5000)).toBe(7500);
  });

  it("rounds to a whole minor unit, half away from zero", () => {
    // 1 second at 1.00/h is 0.0277 cents: rounds to 0.
    expect(amountForSeconds(1, 100)).toBe(0);
    // 18 seconds at 1.00/h is exactly half a cent: rounds up.
    expect(amountForSeconds(18, 100)).toBe(1);
    expect(Number.isInteger(amountForSeconds(1234, 3333))).toBe(true);
  });

  it("costs nothing for no time or a zero rate", () => {
    expect(amountForSeconds(0, 5000)).toBe(0);
    expect(amountForSeconds(-60, 5000)).toBe(0);
    expect(amountForSeconds(3600, 0)).toBe(0);
  });
});

describe("dates", () => {
  it("accepts only real calendar dates", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-1-01")).toBe(false);
  });

  it("locks the lock date itself and everything before it", () => {
    expect(isLocked("2026-11-30", "2026-11-30")).toBe(true);
    expect(isLocked("2026-11-01", "2026-11-30")).toBe(true);
    expect(isLocked("2026-12-01", "2026-11-30")).toBe(false);
    expect(isLocked("2020-01-01", null)).toBe(false);
  });

  it("tells overlapping ranges, open ends included", () => {
    const open = { validFrom: "2026-01-01", validTo: null };
    expect(
      rangesOverlap(open, { validFrom: "2030-01-01", validTo: null }),
    ).toBe(true);
    expect(
      rangesOverlap(
        { validFrom: "2026-01-01", validTo: "2026-06-30" },
        { validFrom: "2026-07-01", validTo: null },
      ),
    ).toBe(false);
    expect(
      rangesOverlap(
        { validFrom: "2026-01-01", validTo: "2026-07-01" },
        { validFrom: "2026-07-01", validTo: null },
      ),
    ).toBe(true);
  });
});

describe("rate of the day (00 rule 13)", () => {
  const history = [
    rate("old", 4000, "2026-01-01", "2026-06-30"),
    rate("new", 5000, "2026-07-01"),
  ];

  it("takes the rate in force on the entry's own day, not today's", () => {
    expect(rateOn(history, "2026-03-15")?.id).toBe("old");
    expect(rateOn(history, "2026-06-30")?.id).toBe("old");
    expect(rateOn(history, "2026-07-01")?.id).toBe("new");
    expect(rateOn(history, "2025-12-31")).toBeNull();
  });

  it("prefers the member's rate, then a role's, then the default", () => {
    const sources = {
      member: [rate("member", 9000, "2026-05-01")],
      roles: [[], [rate("role", 6000, "2026-01-01")]],
      fallback: [rate("default", 3000, "2020-01-01")],
    };
    expect(resolvePersonRate("2026-05-01", sources)?.id).toBe("member");
    expect(resolvePersonRate("2026-04-30", sources)?.id).toBe("role");
    expect(resolvePersonRate("2025-06-01", sources)?.id).toBe("default");
    expect(resolvePersonRate("2019-06-01", sources)).toBeNull();
  });

  it("reads a member's role list in order", () => {
    expect(memberRoles("admin, machinist")).toEqual(["admin", "machinist"]);
    expect(memberRoles(null)).toEqual([]);
  });
});

describe("samePosting", () => {
  const posting: LabourPosting = {
    projectId: "p",
    taskId: "t",
    userId: "u",
    entryDate: "2026-12-01",
    seconds: 3600,
    rateMinor: 5000,
    rateId: "r",
    amountMinor: 5000,
    billable: false,
    billRateMinor: null,
    billRateId: null,
    billAmountMinor: null,
  };

  it("posts nothing when nothing costed changed", () => {
    expect(samePosting(posting, { ...posting })).toBe(true);
    expect(samePosting(null, null)).toBe(true);
  });

  it("re-posts when time, day, task, billable or rate changed", () => {
    expect(
      samePosting(posting, { ...posting, seconds: 7200, amountMinor: 10000 }),
    ).toBe(false);
    expect(samePosting(posting, { ...posting, entryDate: "2026-12-02" })).toBe(
      false,
    );
    expect(samePosting(posting, { ...posting, taskId: "t2" })).toBe(false);
    expect(samePosting(posting, { ...posting, billable: true })).toBe(false);
    expect(samePosting(posting, null)).toBe(false);
  });
});

describe("currencies", () => {
  it("knows ISO codes and their decimals", () => {
    expect(isKnownCurrency("USD")).toBe(true);
    expect(isKnownCurrency("usd")).toBe(false);
    expect(isKnownCurrency("XYZQ")).toBe(false);
    expect(currencyDecimals("USD")).toBe(2);
    expect(currencyDecimals("JPY")).toBe(0);
  });
});
