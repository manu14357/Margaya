import { describe, expect, it, vi } from "vitest";

// Pure rules of stock planning: when an item is short, how much to order,
// what a kanban card refills, what blocks an item's unit, and how an opening
// stock file is recognised.
vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));

const { judgeMinimum, levelRefill, lotsFor, reorderAmount, waitsForRefill } =
  await import("../../apps/api/src/inventory-stock/reorder-rules");
const { stockChangeProblems } = await import(
  "../../apps/api/src/inventory-stock/item-use"
);
const { openingBatches } = await import(
  "../../apps/api/src/inventory-stock/opening-stock"
);

const day = (date: string) => new Date(`${date}T12:00:00Z`);

describe("below minimum", () => {
  const base = {
    available: "4",
    minQuantity: "5",
    belowMinimumSince: null,
    hasProject: true,
    task: null,
    leadTimeDays: null,
    now: day("2026-12-10"),
  };

  it("is short only strictly under the minimum", () => {
    expect(judgeMinimum({ ...base, available: "5" })).toEqual({
      state: "fine",
    });
    expect(judgeMinimum({ ...base, minQuantity: null })).toEqual({
      state: "fine",
    });
    expect(judgeMinimum(base)).toEqual({
      state: "short",
      isNew: true,
      createTask: true,
    });
    expect(judgeMinimum({ ...base, available: "-1" }).state).toBe("short");
  });

  it("asks for no task without a project", () => {
    expect(judgeMinimum({ ...base, hasProject: false })).toMatchObject({
      createTask: false,
    });
  });

  it("never opens a second task while one is open", () => {
    expect(
      judgeMinimum({
        ...base,
        belowMinimumSince: day("2026-12-01"),
        task: { open: true, closedAt: null },
      }),
    ).toEqual({ state: "short", isNew: false, createTask: false });
    // The open task is from an earlier shortage.
    expect(
      judgeMinimum({ ...base, task: { open: true, closedAt: null } }),
    ).toEqual({ state: "short", isNew: true, createTask: false });
  });

  it("stays quiet for the lead time after the task was closed", () => {
    const closed = {
      ...base,
      belowMinimumSince: day("2026-12-01"),
      task: { open: false, closedAt: day("2026-12-05") },
    };
    // 7 days when no lead time is set.
    expect(judgeMinimum(closed)).toMatchObject({ createTask: false });
    expect(judgeMinimum({ ...closed, now: day("2026-12-12") })).toMatchObject({
      createTask: true,
    });
    expect(judgeMinimum({ ...closed, leadTimeDays: 3 })).toMatchObject({
      createTask: true,
    });
    expect(judgeMinimum({ ...closed, leadTimeDays: 30 })).toMatchObject({
      createTask: false,
    });
  });

  it("asks again at once for a new shortage", () => {
    expect(
      judgeMinimum({
        ...base,
        task: { open: false, closedAt: day("2026-12-09") },
      }),
    ).toMatchObject({ isNew: true, createTask: true });
  });

  it("recovers when stock is back", () => {
    expect(
      judgeMinimum({
        ...base,
        available: "9",
        belowMinimumSince: day("2026-12-01"),
      }),
    ).toEqual({ state: "recovered" });
  });
});

describe("a card whose task was closed", () => {
  const now = new Date("2026-03-20T12:00:00Z");
  const closed = (day: string) => ({
    open: false,
    closedAt: new Date(`2026-03-${day}T12:00:00Z`),
  });
  const base = { refilledSince: false, leadTimeDays: 5, now };

  it("waits the lead time, or a week when none is set", () => {
    expect(waitsForRefill({ ...base, task: closed("16") })).toBe(true);
    expect(waitsForRefill({ ...base, task: closed("15") })).toBe(false);
    const unknown = { ...base, leadTimeDays: null };
    expect(waitsForRefill({ ...unknown, task: closed("14") })).toBe(true);
    expect(waitsForRefill({ ...unknown, task: closed("13") })).toBe(false);
  });

  it("asks at once when goods came in, or when there was no task", () => {
    expect(
      waitsForRefill({ ...base, refilledSince: true, task: closed("19") }),
    ).toBe(false);
    expect(waitsForRefill({ ...base, task: null })).toBe(false);
  });
});

describe("how much to order", () => {
  it("fills up to the maximum, or the minimum without one", () => {
    expect(
      reorderAmount({
        available: "3",
        minQuantity: "10",
        maxQuantity: "50",
        reorderQuantity: null,
      }),
    ).toBe("47");
    expect(
      reorderAmount({
        available: "-2.5",
        minQuantity: "10",
        maxQuantity: null,
        reorderQuantity: null,
      }),
    ).toBe("12.5");
  });

  it("orders whole lots that reach the minimum", () => {
    expect(
      reorderAmount({
        available: "3",
        minQuantity: "10",
        maxQuantity: "50",
        reorderQuantity: "4",
      }),
    ).toBe("8");
    expect(lotsFor("8", "4")).toBe(2n);
    expect(lotsFor("8.000001", "4")).toBe(3n);
  });

  it("refills a location with whole cards", () => {
    expect(levelRefill("2", "10", "5")).toBe("10");
    expect(levelRefill("9.5", "10", "5")).toBe("5");
  });
});

describe("changing an item's unit or tracking", () => {
  const item = { id: "i1", number: "P-1", revision: "B" };
  const unused = {
    moved: false,
    numbered: false,
    open: false,
    documented: false,
    ordered: false,
    planned: false,
  };
  const codes = (
    change: { unit: boolean; tracking: boolean },
    use: Partial<typeof unused>,
  ) =>
    stockChangeProblems(item, change, { ...unused, ...use }).map(
      (problem) => `${problem.severity}:${problem.code}`,
    );

  it("is free while the item was never used", () => {
    expect(codes({ unit: true, tracking: true }, {})).toEqual([]);
  });

  it("is refused once stock moved", () => {
    expect(codes({ unit: true, tracking: false }, { moved: true })).toEqual([
      "block:item_has_movements",
    ]);
    expect(codes({ unit: false, tracking: true }, { moved: true })).toEqual([
      "block:item_has_movements",
    ]);
    const [problem] = stockChangeProblems(
      item,
      { unit: true, tracking: true },
      { ...unused, moved: true },
    );
    expect(problem?.message).toContain("P-1 rev B");
    expect(problem?.message).toContain("unit and tracking");
  });

  it("is refused while a document or count is open", () => {
    expect(codes({ unit: false, tracking: true }, { open: true })).toEqual([
      "block:item_in_open_stock_work",
    ]);
  });

  it("keeps the unit, not the tracking, for old documents and orders", () => {
    expect(
      codes({ unit: true, tracking: false }, { documented: true }),
    ).toEqual(["block:item_has_movements"]);
    expect(
      codes({ unit: false, tracking: true }, { documented: true }),
    ).toEqual([]);
    expect(codes({ unit: true, tracking: false }, { ordered: true })).toEqual([
      "block:item_on_open_orders",
    ]);
    expect(codes({ unit: false, tracking: true }, { ordered: true })).toEqual(
      [],
    );
  });

  it("warns when minimums are typed in the unit", () => {
    expect(codes({ unit: true, tracking: false }, { planned: true })).toEqual([
      "warn:item_planned_in_unit",
    ]);
  });
});

describe("opening stock files", () => {
  type Row = Parameters<typeof openingBatches>[0][number];
  const row = (itemId: string, siteId: string, quantity: string, binId = "b") =>
    ({
      item: { id: itemId, number: itemId, revision: "" },
      siteId,
      binId,
      quantity,
      enteredQuantity: quantity,
      enteredUnitId: null,
      conversionFactor: null,
      note: null,
    }) as unknown as Row;
  const hashes = (rows: Row[]) => openingBatches(rows).map((b) => b.hash);

  it("knows the same rows again, in any order and number format", () => {
    const first = hashes([
      row("i1", "s1", "5"),
      row("i2", "s1", "2.5"),
      row("i1", "s2", "1"),
    ]);
    expect(first).toHaveLength(2);
    expect(
      hashes([
        row("i1", "s2", "1.0"),
        row("i2", "s1", "2.500"),
        row("i1", "s1", "5"),
      ]),
    ).toEqual(first);
  });

  it("takes another quantity or place as another file", () => {
    const [first] = hashes([row("i1", "s1", "5")]);
    expect(hashes([row("i1", "s1", "6")])).not.toEqual([first]);
    expect(hashes([row("i1", "s1", "5", "other")])).not.toEqual([first]);
    expect(hashes([row("i1", "s2", "5")])).not.toEqual([first]);
  });

  it("splits a long file into documents with hashes of their own", () => {
    const rows = Array.from({ length: 1_201 }, (_, index) =>
      row(`i${String(index).padStart(5, "0")}`, "s1", "1"),
    );
    const batches = openingBatches(rows);
    expect(batches.length).toBeGreaterThan(1);
    expect(new Set(batches.map((batch) => batch.hash)).size).toBe(
      batches.length,
    );
    expect(batches.flatMap((batch) => batch.rows)).toHaveLength(1_201);
  });
});
