import { describe, expect, it } from "vitest";
import { reworkOperations } from "../../../apps/api/src/item-method/rework";
import {
  outsidePrice,
  piecesToReport,
} from "../../../apps/api/src/outside-work/service";
import { boxStats } from "../../../apps/api/src/production-extras/analysis";
import { splitSeconds } from "../../../apps/api/src/production-extras/batches";
import {
  lastOperations,
  type ProgressOperation,
} from "../../../apps/api/src/production-floor/progress";
import { madeLotExpiry } from "../../../apps/api/src/work-order-material/expiry";

describe("made lot expiry", () => {
  const base = {
    current: "2027-06-01",
    computed: true,
    madeOn: "2027-01-01",
    shelfLifeDays: 30 as number | null,
    componentExpiry: null as string | null,
  };

  it("counts the shelf life from the make date", () => {
    expect(madeLotExpiry(base)).toBe("2027-01-31");
  });

  it("keeps a typed expiry", () => {
    expect(madeLotExpiry({ ...base, computed: false })).toBe("2027-06-01");
  });

  it("takes a component's earlier expiry", () => {
    expect(madeLotExpiry({ ...base, componentExpiry: "2027-01-15" })).toBe(
      "2027-01-15",
    );
    expect(madeLotExpiry({ ...base, componentExpiry: "2027-03-01" })).toBe(
      "2027-01-31",
    );
  });

  it("uses the component expiry alone when the item has no limit", () => {
    expect(
      madeLotExpiry({
        ...base,
        current: null,
        shelfLifeDays: null,
        componentExpiry: "2027-02-01",
      }),
    ).toBe("2027-02-01");
    expect(
      madeLotExpiry({ ...base, current: null, shelfLifeDays: null }),
    ).toBeNull();
  });
});

describe("outside price", () => {
  it("adds no setup price above the minimum", () => {
    expect(
      outsidePrice({ unitPrice: "2.5", minimumPrice: "10", quantity: "8" }),
    ).toEqual({
      unitPrice: "2.5",
      setupPrice: "0",
    });
  });

  it("tops a small order up to the minimum", () => {
    expect(
      outsidePrice({ unitPrice: "2.5", minimumPrice: "10", quantity: "3" }),
    ).toEqual({
      unitPrice: "2.5",
      setupPrice: "2.5",
    });
  });
});

describe("pieces a receipt reports", () => {
  const base = {
    arrived: "6",
    back: "10",
    good: "4",
    scrapped: "0",
    target: "10",
  };

  it("reports what arrived", () => {
    expect(Number(piecesToReport(base))).toBe(6);
  });

  it("catches up on a receipt the floor refused", () => {
    expect(Number(piecesToReport({ ...base, good: "0" }))).toBe(10);
  });

  it("leaves pieces made in house alone and never passes the target", () => {
    const half = { arrived: "5", back: "5", good: "5", scrapped: "0" };
    expect(Number(piecesToReport({ ...half, target: "10" }))).toBe(5);
    expect(Number(piecesToReport({ ...base, good: "10" }))).toBe(0);
    expect(Number(piecesToReport({ ...base, good: "0", scrapped: "3" }))).toBe(
      7,
    );
  });
});

describe("batch time split", () => {
  it("adds up to the total", () => {
    const parts = splitSeconds(100, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
  });

  it("follows the pieces", () => {
    expect(splitSeconds(600, [10, 20, 30])).toEqual([100, 200, 300]);
  });

  it("splits evenly when nothing was made", () => {
    expect(splitSeconds(10, [0, 0])).toEqual([5, 5]);
    expect(splitSeconds(10, [-3, 0])).toEqual([5, 5]);
  });

  it("handles no members", () => {
    expect(splitSeconds(10, [])).toEqual([]);
  });
});

describe("box stats", () => {
  it("is null without values", () => {
    expect(boxStats([])).toBeNull();
  });

  it("interpolates the quartiles", () => {
    expect(boxStats([4, 1, 3, 2, 5])).toEqual({
      min: 1,
      q1: 2,
      median: 3,
      q3: 4,
      max: 5,
    });
    expect(boxStats([1, 2, 3, 4])).toEqual({
      min: 1,
      q1: 1.8,
      median: 2.5,
      q3: 3.3,
      max: 4,
    });
  });

  it("handles one value", () => {
    expect(boxStats([7])).toEqual({ min: 7, q1: 7, median: 7, q3: 7, max: 7 });
  });
});

describe("rework routing operations", () => {
  it("needs at least one named operation", () => {
    expect(() => reworkOperations([])).toThrow();
    expect(() => reworkOperations([{ name: "  " }])).toThrow();
  });

  it("trims names and fills defaults", () => {
    const [one] = reworkOperations([{ name: " Grind " }]);
    expect(one?.name).toBe("Grind");
    expect(one?.processId).toBeNull();
  });
});

describe("last operations with a rework routing", () => {
  const operation = (
    id: string,
    values: Partial<ProgressOperation> = {},
  ): ProgressOperation => ({
    id,
    status: "ready",
    targetQuantity: "10",
    goodQuantity: "0",
    scrappedQuantity: "0",
    reworkOfId: null,
    ...values,
  });

  it("never counts a routing's lead-up step as last", () => {
    // a → b; a routing redoes b with r1 → r2, where only r2 is "rework of" b
    // (addReworkRouting links the steps to each other, not to b).
    const operations = [
      operation("a"),
      operation("b"),
      operation("r1"),
      operation("r2", { reworkOfId: "b" }),
    ];
    const links = [
      { operationId: "b", dependsOnId: "a" },
      { operationId: "r2", dependsOnId: "r1" },
    ];
    expect(lastOperations(operations, links).map(({ id }) => id)).toEqual([
      "b",
    ]);
  });
});
