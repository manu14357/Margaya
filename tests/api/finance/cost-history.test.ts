import { describe, expect, it, vi } from "vitest";
import type { ConfigurationRow } from "../../../apps/api/src/database/schema";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { entriesOn } = await import(
  "../../../apps/api/src/finance/cost-history"
);
const { weightedCost } = await import(
  "../../../apps/api/src/finance/fifo-math"
);
const { configuredMethod } = await import(
  "../../../apps/api/src/finance/quote-cost"
);
const { computeRollup } = await import(
  "../../../apps/api/src/item-method/rollup-math"
);

const entry = (
  entryNumber: number,
  day: string,
  values: Partial<Parameters<typeof entriesOn>[0][number]> = {},
) => ({
  entryNumber,
  day,
  kind: "purchase" as const,
  quantity: "10",
  unitCost: "4",
  onHandBefore: "0",
  reversesEntry: null,
  ...values,
});

describe("entriesOn", () => {
  it("leaves out what is dated later, whenever it was booked", () => {
    const entries = [
      entry(1, "2026-12-01"),
      entry(2, "2026-12-09"),
      entry(3, "2026-12-03", { onHandBefore: "20" }),
    ];
    expect(
      entriesOn(entries, "2026-12-05").map((row) => [
        row.entryNumber,
        row.onHandBefore,
      ]),
    ).toEqual([
      [1, "0"],
      // Booked after the receipt of the 9th, which was not there on the 3rd.
      [3, "10"],
    ]);
    expect(entriesOn(entries, "2026-12-09")).toHaveLength(3);
    expect(entriesOn(entries, "2026-11-30")).toEqual([]);
  });

  it("does not take off a later receipt that was taken back by then", () => {
    const entries = [
      entry(1, "2026-12-09"),
      entry(2, "2026-12-09", {
        kind: "takeback",
        reversesEntry: 1,
        onHandBefore: "10",
      }),
      entry(3, "2026-12-03"),
    ];
    expect(entriesOn(entries, "2026-12-05")[0]?.onHandBefore).toBe("0");
  });
});

describe("weightedCost", () => {
  it("has no answer when a part has no cost", () => {
    expect(
      weightedCost([
        { quantity: "2", unitCost: "4" },
        { quantity: "1", unitCost: null },
      ]),
    ).toBeNull();
  });
});

describe("configuredMethod", () => {
  it("costs the parts and steps the answers kept, not every option", () => {
    const operation = (id: string) => ({
      id,
      name: id,
      processId: null,
      workCenterId: null,
      setupMinutes: 0,
      runMinutes: 60,
    });
    const root = {
      id: "m",
      itemId: "PUMP",
      version: 1,
      lines: ["steel", "brass"].map((componentItemId) => ({
        id: componentItemId,
        componentItemId,
        componentMethodId: null,
        quantityPer: 1,
        scrapPercent: 0,
      })),
      operations: [operation("cut"), operation("polish")],
    };
    const method = configuredMethod(root, new Map([["m", root]]), {
      materials: [{ itemId: "steel", quantityPer: "3", scrapPercent: "0" }],
      routing: [
        { methodOperationId: "cut", setupMinutes: "0", runMinutes: "30" },
      ],
    } as unknown as Pick<ConfigurationRow, "materials" | "routing">);
    const item = (id: string) => ({ id, number: id, revision: "", name: id });
    const cost = (from: typeof method) =>
      computeRollup({
        rootItemId: "PUMP",
        rootMethodId: "m",
        lotSize: 1,
        methods: new Map([["m", from]]),
        items: new Map(
          ["PUMP", "steel", "brass"].map((id) => [id, item(id)] as const),
        ),
        ratesFor: () => ({
          labour: 0,
          machine: 1000,
          overhead: 0,
          source: "default",
        }),
        assumedCosts: new Map([
          ["steel", 100],
          ["brass", 900],
        ]),
      }).perUnit;
    expect(cost(root).material).toBe(1000);
    expect(cost(method).material).toBe(300);
    expect(method.operations).toMatchObject([{ id: "cut", runMinutes: 30 }]);
  });
});
