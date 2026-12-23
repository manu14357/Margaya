import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { comparableAmount, markBest } = await import(
  "../../../apps/api/src/rfq/read"
);
const { sortedQuantities } = await import("../../../apps/api/src/rfq/lines");
const { reopenedQuoteStatus, requestAllows, quoteMachine, rfqMachine } =
  await import("../../../apps/api/src/rfq/status");

const best = (cells: { quantity: string; comparable: string | null }[]) =>
  markBest(cells).map((cell) => cell.best);

describe("comparing quotes", () => {
  it("keeps the company's own currency as it is", () => {
    expect(
      comparableAmount("120.5", { currency: "USD", exchangeRate: "1" }, "USD"),
    ).toBe("120.5");
  });

  it("waits for a rate before it compares another currency", () => {
    const euro = { currency: "EUR", exchangeRate: "1.000000000000" };
    expect(comparableAmount("100", euro, "USD")).toBeNull();
    expect(
      comparableAmount("100", { ...euro, exchangeRate: "1.0845" }, "USD"),
    ).toBe("108.45");
  });

  it("marks the lowest of each quantity, and every tie", () => {
    expect(
      best([
        { quantity: "10", comparable: "100" },
        { quantity: "10.000000", comparable: "99.99" },
        { quantity: "50", comparable: "400" },
        { quantity: "50", comparable: "400.0000" },
      ]),
    ).toEqual([false, true, true, true]);
  });

  it("marks nothing while an offer can't be compared, or when it is alone", () => {
    expect(
      best([
        { quantity: "10", comparable: "100" },
        { quantity: "10", comparable: null },
        { quantity: "50", comparable: "400" },
      ]),
    ).toEqual([false, false, false]);
  });

  it("compares as numbers, not as text", () => {
    expect(
      best([
        { quantity: "1", comparable: "9" },
        { quantity: "1", comparable: "10" },
      ]),
    ).toEqual([true, false]);
  });
});

describe("quantities to price", () => {
  it("sorts them and refuses the same one twice", () => {
    expect(sortedQuantities(["100", "9", "50.5"])).toEqual([
      "9",
      "50.5",
      "100",
    ]);
    expect(() => sortedQuantities(["10", "10.0"])).toThrow(
      /each quantity once/,
    );
  });
});

describe("statuses", () => {
  it("lets nobody edit an accepted, ordered or cancelled quote", () => {
    for (const status of ["active", "ordered", "cancelled"] as const) {
      expect(quoteMachine.actions.edit.from).not.toContain(status);
    }
  });

  it("orders a request only while it is open", () => {
    expect(rfqMachine.actions.order.from).toEqual(["sent"]);
  });

  it("freezes a quote once its request is closed or cancelled", () => {
    for (const status of ["closed", "cancelled"] as const) {
      for (const action of ["edit", "accept", "reopen", "order"] as const) {
        expect(requestAllows(action, status)).toBe(false);
      }
    }
    expect(requestAllows("edit", "sent")).toBe(true);
    expect(requestAllows("order", null)).toBe(true);
  });

  it("returns a reopened quote to where it was", () => {
    expect(reopenedQuoteStatus({ submittedAt: new Date(), rfqId: "r" })).toBe(
      "submitted",
    );
    expect(reopenedQuoteStatus({ submittedAt: null, rfqId: "r" })).toBe(
      "requested",
    );
    expect(reopenedQuoteStatus({ submittedAt: null, rfqId: null })).toBe(
      "draft",
    );
  });
});
