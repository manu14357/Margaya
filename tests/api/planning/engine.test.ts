import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  isoWeek,
  mondayOf,
} from "../../../apps/api/src/planning/dates";
import {
  type BomLine,
  type DemandRow,
  type ItemFacts,
  type ItemSettings,
  type KeptOrder,
  lowLevelCodes,
  type PlanFacts,
  pairKey,
  partsFor,
  plan,
  roundUp,
  type SupplyRow,
} from "../../../apps/api/src/planning/engine";
import { materialFor } from "../../../apps/api/src/work-order/quantities";

// Wednesday 16 December 2026 is "today": week 51 starts on Monday the 14th.
const TODAY = "2026-12-16";
const SITE = "s1";

const defaults: ItemSettings = {
  policy: "lot_for_lot",
  safetyStock: 0,
  reorderPoint: null,
  reorderQuantity: null,
  maxQuantity: null,
  minOrder: null,
  multiple: null,
  periodWeeks: 1,
  leadTimeDays: 7,
  timeFenceDays: 0,
  supplierId: null,
};

const item = (id: string, supply: "make" | "buy" = "buy"): ItemFacts => ({
  id,
  label: id.toUpperCase(),
  supply,
  decimals: 0,
});

function facts(overrides: Partial<PlanFacts> = {}): PlanFacts {
  return {
    today: TODAY,
    horizonWeeks: 12,
    toleranceDays: 7,
    items: new Map([["a", item("a")]]),
    bom: new Map(),
    settings: new Map(),
    defaults,
    stock: new Map(),
    demand: [],
    supply: [],
    forecasts: [],
    kept: [],
    ...overrides,
  };
}

const sale = (
  itemId: string,
  day: string,
  quantity: number,
  label = "SO-1",
): DemandRow => ({
  itemId,
  siteId: SITE,
  day,
  quantity,
  source: { type: "sales_order", id: label, label },
});

const purchase = (
  itemId: string,
  day: string,
  quantity: number,
  label = "PO-1",
): SupplyRow => ({
  itemId,
  siteId: SITE,
  day,
  quantity,
  source: { type: "purchase_order_line", id: `${label}-line`, label },
  movable: true,
  cancellable: true,
});

const settings = (itemId: string, patch: Partial<ItemSettings>) =>
  new Map([[pairKey(itemId, SITE), { ...defaults, ...patch }]]);

describe("planning dates", () => {
  it("counts weeks from Monday with ISO numbers", () => {
    expect(mondayOf(TODAY)).toBe("2026-12-14");
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
    expect(isoWeek(TODAY)).toBe(51);
    expect(isoWeek("2027-01-01")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(daysBetween("2026-12-16", "2026-12-09")).toBe(-7);
  });
});

describe("parts with expected loss", () => {
  it("asks for what a work order asks for", () => {
    for (const quantityPer of [2, 0.5, 1.25, 0.166667, 0.333333, 0.004331]) {
      for (const scrapPercent of [0, 2.5, 10, 33.333, 35, 60, 99]) {
        for (const pieces of [1, 6, 7.5, 90, 4875]) {
          for (const decimals of [0, 2, 3]) {
            expect(
              partsFor(
                { componentId: "x", quantityPer, scrapPercent },
                pieces,
                decimals,
              ),
              `${quantityPer} with ${scrapPercent}% for ${pieces}`,
            ).toBeCloseTo(
              Number(
                materialFor(
                  {
                    quantityPer: String(quantityPer),
                    scrapPercent: String(scrapPercent),
                  },
                  String(pieces),
                  decimals,
                ),
              ),
              9,
            );
          }
        }
      }
    }
  });

  it("orders 100 for 90 pieces with 10% loss, through a kit too", () => {
    const partOrders = (bom: [string, BomLine[]][]) =>
      plan(
        facts({
          items: new Map([
            ["top", item("top", "make")],
            ["kit", item("kit", "make")],
            ["nut", item("nut")],
          ]),
          bom: new Map(bom),
          demand: [sale("top", "2027-01-20", 90)],
        }),
      )
        .orders.filter((order) => order.itemId === "nut")
        .map((order) => order.quantity);
    expect(
      partOrders([
        [
          "top",
          [
            {
              componentId: "nut",
              quantityPer: 1,
              scrapPercent: 10,
              phantom: false,
            },
          ],
        ],
      ]),
    ).toEqual([100]);
    // 10% of the kits and 50% of the nuts are lost: 90 / 0.9 / 0.5.
    expect(
      partOrders([
        [
          "top",
          [
            {
              componentId: "kit",
              quantityPer: 1,
              scrapPercent: 10,
              phantom: true,
            },
          ],
        ],
        [
          "kit",
          [
            {
              componentId: "nut",
              quantityPer: 1,
              scrapPercent: 50,
              phantom: false,
            },
          ],
        ],
      ]),
    ).toEqual([200]);
  });

  it("stays finite should a line say 100%", () => {
    expect(
      partsFor({ componentId: "x", quantityPer: 2, scrapPercent: 100 }, 5, 0),
    ).toBe(10);
  });
});

describe("planning engine", () => {
  it("orders what is short, due when needed and released its lead time before", () => {
    const result = plan(
      facts({
        stock: new Map([[pairKey("a", SITE), 10]]),
        demand: [sale("a", "2026-12-30", 50, "SO-12")],
      }),
    );
    expect(result.orders).toHaveLength(1);
    const [order] = result.orders;
    expect(order).toMatchObject({
      kind: "buy",
      quantity: 40,
      dueDate: "2026-12-30",
      releaseDate: "2026-12-23",
    });
    expect(order?.reason).toEqual({
      code: "short",
      params: {
        quantity: 40,
        week: 53,
        source: "SO-12",
        sourceId: "SO-12",
        sourceType: "sales_order",
        more: 0,
        late: 0,
        fence: 0,
      },
    });
    expect(result.actions.map((a) => a.kind)).toEqual(["order"]);
  });

  it("orders once a week for all that is short in it, due the first day", () => {
    const result = plan(
      facts({
        stock: new Map([[pairKey("a", SITE), 10]]),
        demand: [
          sale("a", "2026-12-29", 8, "SO-1"),
          sale("a", "2026-12-30", 12, "SO-2"),
          sale("a", "2026-12-31", 5, "SO-3"),
          sale("a", "2027-01-05", 4, "SO-4"),
        ],
      }),
    );
    expect(
      result.orders.map((order) => [order.dueDate, order.quantity]),
    ).toEqual([
      ["2026-12-30", 15],
      ["2027-01-05", 4],
    ]);
    expect(result.orders[0]?.reason.params).toMatchObject({
      quantity: 15,
      source: "SO-2",
      more: 1,
    });
  });

  it("releases today, and says how late, when the lead time has passed", () => {
    const result = plan(facts({ demand: [sale("a", "2026-12-18", 5)] }));
    expect(result.orders[0]).toMatchObject({
      dueDate: "2026-12-18",
      releaseDate: TODAY,
    });
    expect(result.orders[0]?.reason.params.late).toBe(5);
  });

  it("plans nothing when stock and open orders cover the demand", () => {
    const result = plan(
      facts({
        stock: new Map([[pairKey("a", SITE), 20]]),
        supply: [purchase("a", "2026-12-30", 30)],
        demand: [sale("a", "2027-01-05", 50)],
      }),
    );
    expect(result.orders).toEqual([]);
    expect(result.actions).toEqual([]);
  });

  it("expedites an order that comes too late and defers one that comes too early", () => {
    const late = plan(
      facts({
        supply: [purchase("a", "2027-01-20", 30, "PO-9")],
        demand: [sale("a", "2026-12-21", 30)],
      }),
    );
    expect(late.orders).toEqual([]);
    expect(late.actions).toMatchObject([
      {
        kind: "expedite",
        target: { type: "purchase_order_line", id: "PO-9-line" },
        currentDate: "2027-01-20",
        suggestedDate: "2026-12-21",
        reason: { code: "needed_earlier" },
      },
    ]);
    const early = plan(
      facts({
        supply: [purchase("a", "2026-12-21", 30, "PO-9")],
        demand: [sale("a", "2027-02-01", 30)],
      }),
    );
    expect(early.actions).toMatchObject([
      { kind: "defer", suggestedDate: "2027-02-01" },
    ]);
  });

  it("leaves an order alone inside the tolerance", () => {
    const result = plan(
      facts({
        supply: [purchase("a", "2026-12-24", 30)],
        demand: [sale("a", "2026-12-21", 30)],
      }),
    );
    expect(result.actions).toEqual([]);
  });

  it("cancels an order nothing needs, but never one that holds safety stock", () => {
    const nothing = plan(facts({ supply: [purchase("a", "2026-12-24", 30)] }));
    expect(nothing.actions).toMatchObject([
      { kind: "cancel", reason: { code: "not_needed" } },
    ]);
    const safety = plan(
      facts({
        supply: [purchase("a", "2027-01-24", 30)],
        settings: settings("a", { safetyStock: 20 }),
      }),
    );
    expect(safety.actions.filter((a) => a.kind !== "order")).toEqual([]);
  });

  it("uses up expected demand with actual orders of the same week", () => {
    const result = plan(
      facts({
        demand: [sale("a", "2026-12-29", 12)],
        forecasts: [
          { itemId: "a", siteId: SITE, week: "2026-12-28", quantity: 10 },
          { itemId: "a", siteId: SITE, week: "2027-01-04", quantity: 10 },
        ],
      }),
    );
    // 12 (the order uses the 10 up), then 10 expected the week after.
    expect(result.orders.map((o) => o.quantity)).toEqual([12, 10]);
    expect(result.orders[1]?.reason.params.sourceType).toBe("forecast");
  });

  it("sizes with fixed quantities, minimums and multiples", () => {
    const fixed = plan(
      facts({
        demand: [sale("a", "2027-01-05", 130)],
        settings: settings("a", { policy: "fixed", reorderQuantity: 50 }),
      }),
    );
    expect(fixed.orders.map((o) => o.quantity)).toEqual([150]);
    const minimum = plan(
      facts({
        demand: [sale("a", "2027-01-05", 7)],
        settings: settings("a", { minOrder: 25, multiple: 10 }),
      }),
    );
    expect(minimum.orders.map((o) => o.quantity)).toEqual([30]);
  });

  it("orders up to the maximum once below the reorder point", () => {
    const result = plan(
      facts({
        stock: new Map([[pairKey("a", SITE), 30]]),
        demand: [sale("a", "2027-01-05", 15)],
        settings: settings("a", {
          policy: "reorder_point",
          reorderPoint: 20,
          maxQuantity: 100,
        }),
      }),
    );
    // 30 - 15 = 15 left, under 20: back up to 100.
    expect(result.orders.map((o) => o.quantity)).toEqual([85]);
  });

  it("covers the coming weeks in one order with the period policy", () => {
    const result = plan(
      facts({
        demand: [
          sale("a", "2026-12-22", 10),
          sale("a", "2026-12-29", 10),
          sale("a", "2027-01-05", 10),
          sale("a", "2027-01-12", 10),
        ],
        settings: settings("a", { policy: "period", periodWeeks: 2 }),
      }),
    );
    expect(result.orders.map((o) => [o.dueDate, o.quantity])).toEqual([
      ["2026-12-22", 20],
      ["2027-01-05", 20],
    ]);
  });

  it("suggests nothing for a manual item", () => {
    const result = plan(
      facts({
        demand: [sale("a", "2027-01-05", 10)],
        settings: settings("a", { policy: "manual" }),
      }),
    );
    expect(result.orders).toEqual([]);
  });

  it("plans new needs inside the time fence at its end", () => {
    const result = plan(
      facts({
        demand: [sale("a", "2026-12-18", 10)],
        settings: settings("a", { timeFenceDays: 14 }),
      }),
    );
    expect(result.orders[0]).toMatchObject({ dueDate: "2026-12-30" });
    expect(result.orders[0]?.reason.params.fence).toBe(1);
  });

  it("explodes made items level by level and nets a shared part once", () => {
    const bom = new Map<string, BomLine[]>([
      ["top", [{ componentId: "sub", quantityPer: 2, phantom: false }]],
      ["sub", [{ componentId: "screw", quantityPer: 4, phantom: false }]],
      ["other", [{ componentId: "screw", quantityPer: 1, phantom: false }]],
    ]);
    expect(lowLevelCodes(bom)).toEqual(
      new Map([
        ["other", 0],
        ["screw", 2],
        ["sub", 1],
        ["top", 0],
      ]),
    );
    const result = plan(
      facts({
        items: new Map([
          ["top", item("top", "make")],
          ["sub", item("sub", "make")],
          ["other", item("other", "make")],
          ["screw", item("screw")],
        ]),
        bom,
        stock: new Map([[pairKey("sub", SITE), 4]]),
        demand: [sale("top", "2027-01-20", 5), sale("other", "2027-01-20", 3)],
      }),
    );
    const byItem = new Map(result.orders.map((o) => [o.itemId, o]));
    expect(byItem.get("top")).toMatchObject({
      kind: "make",
      quantity: 5,
      releaseDate: "2027-01-13",
    });
    // 10 subs needed on the 13th, 4 in stock.
    expect(byItem.get("sub")).toMatchObject({
      quantity: 6,
      dueDate: "2027-01-13",
      releaseDate: "2027-01-06",
    });
    // 24 for the subs plus 3 for the other item, one order each date.
    const screws = result.orders.filter((o) => o.itemId === "screw");
    expect(screws.map((o) => [o.dueDate, o.quantity])).toEqual([
      ["2027-01-06", 24],
      ["2027-01-13", 3],
    ]);
    expect(screws[0]?.reason.params.source).toBe("SUB");
  });

  it("takes a kit's parts instead of the kit", () => {
    const result = plan(
      facts({
        items: new Map([
          ["top", item("top", "make")],
          ["kit", item("kit", "make")],
          ["nut", item("nut")],
        ]),
        bom: new Map([
          ["top", [{ componentId: "kit", quantityPer: 1, phantom: true }]],
          ["kit", [{ componentId: "nut", quantityPer: 3, phantom: false }]],
        ]),
        demand: [sale("top", "2027-01-20", 2)],
      }),
    );
    expect(result.orders.map((o) => [o.itemId, o.quantity])).toEqual([
      ["top", 2],
      ["nut", 6],
    ]);
  });

  describe("demand sold with chosen options", () => {
    // The plain TOP takes 2 steel and a primer; these options take 3 steel
    // and an arm, which no parts list names.
    const parts = [
      { componentId: "steel", quantityPer: 3 },
      { componentId: "arm", quantityPer: 1 },
    ];
    const chosen = (quantity: number, inWork?: number): DemandRow => ({
      ...sale("top", "2027-01-20", quantity),
      parts,
      inWork,
    });
    const part = (componentId: string, quantityPer: number) => ({
      componentId,
      quantityPer,
      phantom: false,
    });
    const ordered = (overrides: Partial<PlanFacts>) =>
      Object.fromEntries(
        plan(
          facts({
            items: new Map([
              ["top", item("top", "make")],
              ["steel", item("steel")],
              ["primer", item("primer")],
              ["arm", item("arm")],
            ]),
            bom: new Map([["top", [part("steel", 2), part("primer", 1)]]]),
            ...overrides,
          }),
        ).orders.map((order) => [order.itemId, order.quantity]),
      );

    it("takes the parts of the options, not the plain parts list", () => {
      expect(ordered({ demand: [chosen(4)] })).toEqual({
        top: 4,
        steel: 12,
        arm: 4,
      });
    });

    it("keeps plain and configured lines of one order apart", () => {
      expect(
        ordered({
          demand: [chosen(4), sale("top", "2027-01-20", 1, "SO-2")],
        }),
      ).toEqual({ top: 5, steel: 14, arm: 4, primer: 1 });
    });

    it("takes the plain list for what a minimum order adds", () => {
      expect(
        ordered({
          demand: [chosen(4)],
          settings: settings("top", { minOrder: 10 }),
        }),
      ).toEqual({ top: 10, steel: 24, arm: 4, primer: 6 });
    });

    it("gives what is being made for a line to that line", () => {
      // The earlier plain line still needs its own, with the plain parts.
      const order: SupplyRow = {
        ...purchase("top", "2027-01-05", 4),
        source: { type: "work_order", id: "w1", label: "WO-1" },
      };
      expect(
        ordered({
          demand: [sale("top", "2027-01-06", 1, "SO-2"), chosen(4, 4)],
          supply: [order],
        }),
      ).toEqual({ top: 1, steel: 2, primer: 1 });
    });
  });

  it("keeps firm planned orders as supply and asks to turn them into orders", () => {
    const firm: KeptOrder = {
      id: "p1",
      itemId: "a",
      siteId: SITE,
      kind: "buy",
      status: "firm",
      quantity: 20,
      dueDate: "2027-01-04",
      releaseDate: "2026-12-28",
      supplierId: null,
    };
    const result = plan(
      facts({ kept: [firm], demand: [sale("a", "2027-01-04", 20)] }),
    );
    expect(result.orders).toEqual([]);
    expect(result.actions).toMatchObject([
      { kind: "order", target: { type: "planned_order", id: "p1" } },
    ]);
  });

  it("projects the weeks without suggesting anything for the grid", () => {
    const result = plan(
      facts({
        stock: new Map([[pairKey("a", SITE), 10]]),
        supply: [purchase("a", "2026-12-29", 5)],
        demand: [sale("a", "2027-01-05", 20)],
      }),
      { suggest: false },
    );
    expect(result.orders).toEqual([]);
    const [row] = result.rows;
    expect(row?.buckets.slice(0, 4).map((b) => b.projected)).toEqual([
      10, 10, 15, -5,
    ]);
    expect(row?.shortWeek).toBe("2027-01-04");
  });

  it("gives the same plan for the same facts", () => {
    const input = facts({
      demand: [sale("a", "2027-01-05", 20), sale("a", "2027-01-05", 5, "SO-2")],
    });
    expect(plan(input)).toEqual(plan(input));
  });

  it("rounds up to the unit's decimals", () => {
    expect(roundUp(2.0001, 0)).toBe(3);
    expect(roundUp(2.0, 0)).toBe(2);
    expect(roundUp(1.234, 2)).toBe(1.24);
  });
});
