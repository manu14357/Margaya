import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { remainingOn, takeFromLayers, takesValue, weightedCost } = await import(
  "../../../apps/api/src/finance/fifo-math"
);
const { fifoLineValue, lineValue } = await import(
  "../../../apps/api/src/finance/valuation"
);
const { exceededBudgets } = await import(
  "../../../apps/api/src/finance/budget"
);

const layer = (
  id: string,
  receivedOn: string,
  entryNumber: number,
  remaining: string,
  unitCost: string,
) => ({ id, receivedOn, entryNumber, remaining, unitCost });

describe("takeFromLayers", () => {
  const layers = [
    layer("b", "2026-12-02", 5, "10", "12"),
    layer("a", "2026-12-01", 9, "4", "10"),
    layer("c", "2026-12-02", 3, "6", "11"),
  ];

  it("takes the oldest first: by day, then by entry", () => {
    const { takes, uncovered } = takeFromLayers(layers, "12");
    expect(takes).toEqual([
      { layerId: "a", quantity: "4", unitCost: "10" },
      { layerId: "c", quantity: "6", unitCost: "11" },
      { layerId: "b", quantity: "2", unitCost: "12" },
    ]);
    expect(uncovered).toBe("0");
    expect(takesValue(takes)).toBe("130");
  });

  it("takes a reversed receipt's own layer first", () => {
    const { takes } = takeFromLayers(layers, "5", "b");
    expect(takes).toEqual([{ layerId: "b", quantity: "5", unitCost: "12" }]);
  });

  it("says what the layers can't cover and skips empty layers", () => {
    const { takes, uncovered } = takeFromLayers(
      [
        layer("a", "2026-12-01", 1, "2", "10"),
        layer("z", "2026-12-01", 2, "0", "99"),
      ],
      "5",
    );
    expect(takes).toEqual([{ layerId: "a", quantity: "2", unitCost: "10" }]);
    expect(uncovered).toBe("3");
    expect(takesValue(takes, uncovered, "4")).toBe("32");
  });
});

describe("weightedCost and remainingOn", () => {
  it("weighs by quantity, null for nothing", () => {
    expect(
      weightedCost([
        { quantity: "1", unitCost: "10" },
        { quantity: "3", unitCost: "14" },
      ]),
    ).toBe("13");
    expect(weightedCost([])).toBeNull();
  });

  it("counts only uses up to the day, and gives back reversals", () => {
    const uses = [
      { postingDate: "2026-12-03", quantity: "4" },
      { postingDate: "2026-12-05", quantity: "3" },
      { postingDate: "2026-12-06", quantity: "-3" },
    ];
    const l = { quantity: "10", receivedOn: "2026-12-01" };
    expect(remainingOn(l, uses, "2026-11-30")).toBe("0");
    expect(remainingOn(l, uses, "2026-12-02")).toBe("10");
    expect(remainingOn(l, uses, "2026-12-05")).toBe("3");
    expect(remainingOn(l, uses, "2026-12-06")).toBe("6");
  });
});

describe("valuation lines", () => {
  it("values average stock, zero for none or less, null without a cost", () => {
    expect(lineValue("3", "2.5", 2)).toBe("7.5");
    expect(lineValue("-2", "2.5", 2)).toBe("0");
    expect(lineValue("3", null, 2)).toBeNull();
  });

  it("values layers and the uncovered rest at the item's cost", () => {
    expect(
      fifoLineValue({
        onHand: "10",
        layered: "6",
        layeredValue: "66",
        fallbackCost: "10",
        digits: 2,
      }),
    ).toEqual({ value: "106", unitCost: "10.6" });
  });

  it("caps layers at what is on hand, and is unknown without a fallback", () => {
    expect(
      fifoLineValue({
        onHand: "2",
        layered: "4",
        layeredValue: "40",
        fallbackCost: null,
        digits: 2,
      }).value,
    ).toBe("20");
    expect(
      fifoLineValue({
        onHand: "5",
        layered: "2",
        layeredValue: "20",
        fallbackCost: null,
        digits: 2,
      }).value,
    ).toBeNull();
  });
});

describe("exceededBudgets", () => {
  const budgets = { total: 1000, labour: null, expense: 200, material: null };

  it("names each budget the addition goes over", () => {
    expect(
      exceededBudgets({
        budgets,
        spent: { total: 900, expense: 150, material: 0 },
        adding: { total: 120, expense: 120, material: 0 },
      }),
    ).toEqual(["total", "expense"]);
  });

  it("allows reaching a budget exactly and ignores missing budgets", () => {
    expect(
      exceededBudgets({
        budgets,
        spent: { total: 900, expense: 0, material: 5000 },
        adding: { total: 100, expense: 0, material: 100 },
      }),
    ).toEqual([]);
  });
});
