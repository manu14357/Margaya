import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import {
  type BuildTree,
  buildableNow,
  buildOrder,
  cumulativeLead,
  type TreeItem,
} from "../../../apps/api/src/planning/build";
import type { BomLine, PlanRow } from "../../../apps/api/src/planning/engine";
import {
  parseImportQuantity,
  parseWeek,
} from "../../../apps/api/src/planning/forecast";
import {
  availableToPromise,
  stockDate,
} from "../../../apps/api/src/planning/promise";

const TODAY = "2026-12-16";

const item = (id: string, supply: "make" | "buy", decimals = 0): TreeItem => ({
  id,
  number: id,
  revision: "A",
  name: id,
  unit: "pcs",
  decimals,
  supply,
});

const line = (
  componentId: string,
  quantityPer: number,
  phantom = false,
  scrapPercent = 0,
): BomLine => ({
  componentId,
  quantityPer,
  phantom,
  scrapPercent,
});

// bike = 1 frame (made) + 2 wheels (bought) + 1 kit (phantom: 4 bolts)
// frame = 3 tubes (bought)
function bikeTree(stock: Record<string, number>): BuildTree {
  return {
    items: new Map([
      ["bike", item("bike", "make")],
      ["frame", item("frame", "make")],
      ["wheel", item("wheel", "buy")],
      ["kit", item("kit", "make")],
      ["bolt", item("bolt", "buy")],
      ["tube", item("tube", "buy")],
    ]),
    bom: new Map([
      ["bike", [line("frame", 1), line("wheel", 2), line("kit", 1, true)]],
      ["kit", [line("bolt", 4)]],
      ["frame", [line("tube", 3)]],
    ]),
    stock: new Map(Object.entries(stock)),
    lead: new Map([
      ["bike", 2],
      ["frame", 5],
      ["wheel", 10],
      ["kit", 0],
      ["bolt", 3],
      ["tube", 7],
    ]),
  };
}

describe("buildableNow", () => {
  it("is limited by the scarcest part, kits flattened", () => {
    const result = buildableNow(
      bikeTree({ frame: 10, wheel: 9, bolt: 40 }),
      "bike",
    );
    expect(result.quantity).toBe(4);
    expect(result.parts.map((part) => part.itemId)).toEqual([
      "wheel",
      "bolt",
      "frame",
    ]);
    expect(result.parts[0]).toMatchObject({
      itemId: "wheel",
      perUnit: 2,
      available: 9,
      limiting: true,
    });
    expect(result.parts.find((part) => part.itemId === "kit")).toBeUndefined();
  });

  it("is null without a parts list and zero without stock", () => {
    const tree = bikeTree({});
    expect(buildableNow(tree, "wheel")).toEqual({ quantity: null, parts: [] });
    expect(buildableNow(tree, "bike").quantity).toBe(0);
  });

  it("keeps the unit's decimals and never rounds up", () => {
    const tree = bikeTree({ tube: 10 });
    (tree.items as Map<string, TreeItem>).set(
      "frame",
      item("frame", "make", 2),
    );
    expect(buildableNow(tree, "frame").quantity).toBe(3.33);
  });

  it("counts the loss as a work order does: 100 tubes with 10% loss make 90", () => {
    const tree = (tubes: number): BuildTree => ({
      ...bikeTree({ tube: tubes }),
      bom: new Map([["frame", [line("tube", 1, false, 10)]]]),
    });
    expect(buildableNow(tree(100), "frame").quantity).toBe(90);
    expect(buildableNow(tree(99), "frame").quantity).toBe(89);
    const steps = buildOrder(tree(0), {
      itemId: "frame",
      quantity: 90,
      due: "2026-12-31",
      today: TODAY,
    });
    expect(steps.buy.map((step) => [step.itemId, step.quantity])).toEqual([
      ["tube", 100],
    ]);
  });

  it("makes 6 of one box when each takes a sixth", () => {
    const tree: BuildTree = {
      ...bikeTree({ tube: 1 }),
      bom: new Map([["frame", [line("tube", 0.166667)]]]),
    };
    expect(buildableNow(tree, "frame").quantity).toBe(6);
  });
});

describe("buildOrder", () => {
  it("nets stock level by level and dates steps back by lead time", () => {
    const tree = bikeTree({ frame: 1, wheel: 4, bolt: 0, tube: 3 });
    const result = buildOrder(tree, {
      itemId: "bike",
      quantity: 3,
      due: "2026-12-31",
      today: TODAY,
    });
    expect(result.make).toEqual([
      {
        itemId: "frame",
        level: 1,
        quantity: 2,
        start: "2026-12-24",
        due: "2026-12-29",
        late: false,
      },
      {
        itemId: "bike",
        level: 0,
        quantity: 3,
        start: "2026-12-29",
        due: "2026-12-31",
        late: false,
      },
    ]);
    // 6 wheels needed, 4 in stock; 12 bolts through the kit; 6 tubes, 3 in stock.
    expect(result.buy.map((step) => [step.itemId, step.quantity])).toEqual([
      ["tube", 3],
      ["wheel", 2],
      ["bolt", 12],
    ]);
    const tube = result.buy.find((step) => step.itemId === "tube");
    expect(tube).toMatchObject({
      due: "2026-12-24",
      start: "2026-12-17",
      late: false,
    });
  });

  it("marks a step late when it would have to start before today", () => {
    const result = buildOrder(bikeTree({}), {
      itemId: "bike",
      quantity: 1,
      due: "2026-12-20",
      today: TODAY,
    });
    expect(result.buy.find((step) => step.itemId === "wheel")?.late).toBe(true);
  });

  it("asks for nothing when every part is in stock", () => {
    const result = buildOrder(bikeTree({ frame: 5, wheel: 10, bolt: 20 }), {
      itemId: "bike",
      quantity: 2,
      due: "2026-12-31",
      today: TODAY,
    });
    expect(result.make.map((step) => step.itemId)).toEqual(["bike"]);
    expect(result.buy).toEqual([]);
  });
});

describe("cumulativeLead", () => {
  it("takes the longest chain, a kit adding no time of its own", () => {
    // bike 2 + max(frame 5 + tube 7, wheel 10, kit→bolt 3) = 14
    expect(cumulativeLead(bikeTree({}), "bike")).toBe(14);
    expect(cumulativeLead(bikeTree({}), "wheel")).toBe(10);
  });
});

const row = (
  buckets: { week: string; projected: number; planned?: number }[],
  floor = 0,
): PlanRow => ({
  itemId: "i",
  siteId: "s",
  level: 0,
  onHand: 0,
  floor,
  buckets: buckets.map((bucket) => ({
    week: bucket.week,
    demand: 0,
    supply: 0,
    planned: bucket.planned ?? 0,
    projected: bucket.projected,
  })),
  shortWeek: null,
  latestOrderDate: null,
  demand: [],
  supply: [],
  planned: [],
});

describe("availableToPromise", () => {
  it("is the lowest firm projection from each week on, planned orders left out", () => {
    const weeks = availableToPromise(
      row([
        { week: "2026-12-14", projected: 10 },
        { week: "2026-12-21", projected: 4 },
        // 20 planned arrive: projected 24, firm only 4 less what is needed
        { week: "2026-12-28", projected: 22, planned: 20 },
        { week: "2027-01-04", projected: 30 },
      ]),
    );
    expect(weeks.map((week) => week.available)).toEqual([2, 2, 2, 10]);
    expect(weeks.map((week) => week.number)).toEqual([51, 52, 53, 1]);
    expect(weeks[2]?.projected).toBe(22);
  });

  it("keeps safety stock out and never goes below zero", () => {
    const weeks = availableToPromise(
      row(
        [
          { week: "2026-12-14", projected: 5 },
          { week: "2026-12-21", projected: -3 },
        ],
        2,
      ),
    );
    expect(weeks.map((week) => week.available)).toEqual([0, 0]);
  });
});

describe("stockDate", () => {
  const weeks = availableToPromise(
    row([
      { week: "2026-12-14", projected: 3 },
      { week: "2026-12-21", projected: 8 },
    ]),
  );

  it("is today when it is free this week, else the first week it is", () => {
    expect(stockDate(weeks, 3, TODAY)).toBe(TODAY);
    expect(stockDate(weeks, 5, TODAY)).toBe("2026-12-21");
  });

  // 4 on hand; 5 arrive Friday and 20 the next Thursday; 2 are needed this week.
  const arriving: PlanRow = {
    ...row([]),
    onHand: 4,
    buckets: [
      { week: "2026-12-14", demand: 2, supply: 5, planned: 0, projected: 7 },
      { week: "2026-12-21", demand: 0, supply: 20, planned: 0, projected: 27 },
    ],
    supply: [
      ["2026-12-18", 5],
      ["2026-12-24", 20],
    ].map(([day, quantity]) => ({
      itemId: "i",
      siteId: "s",
      day: day as string,
      quantity: quantity as number,
      source: { type: "purchase_order_line", id: null, label: "PO-1" },
      movable: true,
      cancellable: true,
    })),
  };
  const free = availableToPromise(arriving);
  const dateFor = (quantity: number) =>
    stockDate(free, quantity, TODAY, arriving);

  it("waits for the last receipt it needs, not for that week's Monday", () => {
    expect(dateFor(2)).toBe(TODAY);
    expect(dateFor(3)).toBe("2026-12-18");
    expect(dateFor(7)).toBe("2026-12-18");
    expect(dateFor(8)).toBe("2026-12-24");
    expect(dateFor(28)).toBeNull();
  });

  it("takes a receipt that is late already as arriving today", () => {
    const late = {
      ...arriving,
      supply: arriving.supply.map((one) =>
        one.quantity === 5 ? { ...one, day: "2026-12-08" } : one,
      ),
    };
    expect(stockDate(free, 7, TODAY, late)).toBe(TODAY);
  });

  it("is null when the horizon never has enough", () => {
    expect(stockDate(weeks, 9, TODAY)).toBeNull();
  });
});

describe("parseImportQuantity", () => {
  it("refuses a comma with exactly three digits and reads other decimals", () => {
    for (const text of ["1,000", "12,500", "1,234,567", "0,125"]) {
      expect(parseImportQuantity(text)).toBeNull();
    }
    expect(parseImportQuantity("1000")).toBe("1000");
    expect(parseImportQuantity("1,5")).toBe("1.5");
    expect(parseImportQuantity("2.125")).toBe("2.125");
  });
});

describe("parseWeek", () => {
  it("reads a day or an ISO week as that week's Monday", () => {
    expect(parseWeek("2026-12-17")).toBe("2026-12-14");
    expect(parseWeek("2026-W51")).toBe("2026-12-14");
    expect(parseWeek("2026W1")).toBe("2025-12-29");
    expect(parseWeek(" 2026-w53 ")).toBe("2026-12-28");
  });

  it("refuses what is not a week", () => {
    expect(parseWeek("2025-W53")).toBeNull();
    expect(parseWeek("2026-W54")).toBeNull();
    expect(parseWeek("next week")).toBeNull();
    expect(parseWeek("2026-13-01")).toBeNull();
  });
});
