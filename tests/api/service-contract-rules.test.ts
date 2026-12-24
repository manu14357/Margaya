import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));

const { contractState, pastAllowance, respondBy, termOn } = await import(
  "../../apps/api/src/service-contract/service"
);
const { dueReason, nextDueAfter } = await import(
  "../../apps/api/src/service-plan/service"
);
const { limitFor, daysBetween } = await import(
  "../../apps/api/src/service-return/limits"
);
const { pendingLots } = await import(
  "../../apps/api/src/service-job/close-stock"
);
const { jobActions } = await import("../../apps/api/src/service-job/status");

describe("contract state", () => {
  const contract = (over = {}) => ({
    status: "active" as const,
    startsOn: "2027-01-01",
    endsOn: "2027-12-31" as string | null,
    ...over,
  });
  it("is upcoming before its start and expired after its end", () => {
    expect(contractState(contract(), "2026-12-31")).toBe("upcoming");
    expect(contractState(contract(), "2027-01-01")).toBe("active");
    expect(contractState(contract(), "2027-12-31")).toBe("active");
    expect(contractState(contract(), "2028-01-01")).toBe("expired");
  });
  it("never expires without an end, and cancelled wins", () => {
    expect(contractState(contract({ endsOn: null }), "2040-01-01")).toBe(
      "active",
    );
    expect(contractState(contract({ status: "cancelled" }), "2027-06-01")).toBe(
      "cancelled",
    );
  });
});

describe("contract terms", () => {
  const renewed = {
    startsOn: "2026-01-01",
    endsOn: "2027-12-31",
    nextTermStartsOn: "2027-01-01",
  };
  it("keeps the running term until the next one starts", () => {
    expect(termOn(renewed, "2026-12-01")).toEqual({
      startsOn: "2026-01-01",
      endsOn: "2026-12-31",
      next: "2027-01-01",
    });
    expect(termOn(renewed, "2027-01-01")).toEqual({
      startsOn: "2027-01-01",
      endsOn: "2027-12-31",
      next: null,
    });
  });
  it("is the contract's own dates when it was never renewed", () => {
    expect(
      termOn({ ...renewed, nextTermStartsOn: null }, "2026-12-01"),
    ).toEqual({ startsOn: "2026-01-01", endsOn: "2027-12-31", next: null });
  });
});

describe("contract allowance", () => {
  it("is past only beyond what is included", () => {
    const limits = { includedVisits: 2, includedHours: "10.00" };
    expect(pastAllowance(limits, { visits: 2, hours: "10.00" })).toEqual({
      visits: false,
      hours: false,
    });
    expect(pastAllowance(limits, { visits: 3, hours: "10.25" })).toEqual({
      visits: true,
      hours: true,
    });
  });
  it("has no limit when nothing is included", () => {
    expect(
      pastAllowance(
        { includedVisits: null, includedHours: null },
        { visits: 99, hours: "999" },
      ),
    ).toEqual({ visits: false, hours: false });
  });
  it("owes an answer response hours after the job opened", () => {
    const opened = new Date("2027-03-01T08:00:00Z");
    expect(respondBy(opened, 4)?.toISOString()).toBe(
      "2027-03-01T12:00:00.000Z",
    );
    expect(respondBy(opened, null)).toBeNull();
  });
});

describe("service plans", () => {
  const plan = (over = {}) => ({
    active: true,
    everyMonths: 6 as number | null,
    everyHours: null as number | null,
    leadDays: 7,
    nextDueOn: "2027-06-30" as string | null,
    lastServiceHours: null as string | null,
    ...over,
  });
  it("is due by months from the lead days before the due day", () => {
    expect(dueReason(plan(), { meterHours: null }, "2027-06-22")).toBeNull();
    expect(dueReason(plan(), { meterHours: null }, "2027-06-23")).toBe(
      "months",
    );
  });
  it("is due by running hours since the last job", () => {
    const byHours = plan({
      everyMonths: null,
      nextDueOn: null,
      everyHours: 500,
      lastServiceHours: "1000.0",
    });
    expect(dueReason(byHours, { meterHours: "1499.9" }, "2027-01-01")).toBe(
      null,
    );
    expect(dueReason(byHours, { meterHours: "1500.0" }, "2027-01-01")).toBe(
      "hours",
    );
    expect(dueReason(byHours, { meterHours: null }, "2027-01-01")).toBeNull();
  });
  it("is never due while paused", () => {
    expect(
      dueReason(plan({ active: false }), { meterHours: null }, "2030-01-01"),
    ).toBeNull();
  });
  it("moves the next due day on by its months", () => {
    expect(nextDueAfter({ everyMonths: 6 }, "2027-01-15")).toBe("2027-07-15");
    expect(nextDueAfter({ everyMonths: null }, "2027-01-15")).toBeNull();
    const months = (dueDay: number | null) => {
      const days = ["2027-01-31"];
      for (let i = 0; i < 4; i++) {
        days.push(
          nextDueAfter({ everyMonths: 1, dueDay }, days.at(-1) ?? "") ?? "",
        );
      }
      return days.slice(1);
    };
    expect(months(31)).toEqual([
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
      "2027-05-31",
    ]);
    // A plan kept from before the wanted day was: as it always went on.
    expect(months(null).at(-1)).toBe("2027-05-28");
  });
});

describe("return limits", () => {
  const limits = [
    { customerId: null, itemId: null, days: 30, maxQuantity: null },
    { customerId: "c1", itemId: null, days: 60, maxQuantity: null },
    { customerId: "c1", itemId: "i1", days: 90, maxQuantity: "2" },
    { customerId: null, itemId: "i2", days: 10, maxQuantity: null },
  ];
  it("takes the most specific limit", () => {
    expect(limitFor(limits, "c1", "i1")?.days).toBe(90);
    expect(limitFor(limits, "c1", "i9")?.days).toBe(60);
    expect(limitFor(limits, "c2", "i2")?.days).toBe(10);
    expect(limitFor(limits, "c2", null)?.days).toBe(30);
    expect(limitFor([], "c1", "i1")).toBeNull();
  });
  it("counts whole days", () => {
    expect(daysBetween("2027-01-01", "2027-01-31")).toBe(30);
    expect(daysBetween("2027-03-31", "2027-03-31")).toBe(0);
  });
});

describe("parts at finish", () => {
  it("keeps only existing lots", () => {
    expect(pendingLots([{ lotId: "l1", quantity: "1.50000" }])).toEqual([
      { lotId: "l1", quantity: "1.5" },
    ]);
    expect(() => pendingLots([{ quantity: "1", number: "NEW-1" }])).toThrow();
  });
});

describe("contract jobs and invoicing", () => {
  const facts = {
    status: "completed" as const,
    estimateStatus: "none" as const,
    coverage: "contract" as const,
    estimateLines: 0,
    invoiced: false,
    touched: true,
  };
  const can = () => true;
  it("bills a contract job only at a contract rate", () => {
    expect(jobActions({ ...facts, contractBills: true }, can)).toContain(
      "invoice",
    );
    expect(jobActions({ ...facts, contractBills: false }, can)).not.toContain(
      "invoice",
    );
  });
});
