import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { sameFacts } = await import(
  "../../../apps/api/src/work-order-cost/facts"
);
const { recordChanges } = await import(
  "../../../apps/api/src/work-order-cost/record-changes"
);
const { recordPdfSpec } = await import(
  "../../../apps/api/src/work-order-cost/record-pdf"
);

type Facts = Parameters<typeof sameFacts>[0];

const facts = (): Facts => ({
  order: {
    number: "WO-1",
    itemId: "bracket",
    quantity: "10",
    scrapAllowance: "0",
    completed: "9",
    scrapped: "1",
    received: "9",
    reference: null,
    customer: "Acme",
    startedAt: "2026-12-01T08:00:00.000Z",
    completedAt: "2026-12-02T08:00:00.000Z",
  },
  operations: [
    {
      id: "cut",
      name: "Cut",
      workCenterId: "saw",
      status: "done",
      target: "10",
      good: "9",
      scrapped: "1",
      reworked: "0",
      startedAt: null,
      finishedAt: null,
      finishedBy: "asha",
      shortReason: null,
      time: [{ userId: "asha", kind: "labour", seconds: 3600 }],
    },
  ],
  reports: [],
  steps: [
    {
      id: "width",
      operationId: "cut",
      label: "Width",
      unit: "mm",
      lot: null,
      value: 5,
      file: false,
      passed: true,
      note: null,
      userId: "asha",
      at: "2026-12-01T09:00:00.000Z",
    },
  ],
  inspections: [],
  instructions: [],
  materials: [{ itemId: "steel", lot: "L-1", quantity: "20" }],
  output: [],
  names: {
    people: { asha: "Asha" },
    items: {
      bracket: { number: "BR", revision: "A", name: "Bracket", unit: "EA" },
      steel: { number: "ST", revision: "", name: "Steel", unit: "KG" },
    },
    workCenters: { saw: "Saw" },
  },
});

describe("sameFacts", () => {
  it("ignores the order of keys and rows, and names, and sees the rest", () => {
    const before = facts();
    before.materials.push({ itemId: "bolt", lot: null, quantity: "8" });
    const renamed = facts();
    renamed.names.people.asha = "Asha R";
    renamed.order = Object.fromEntries(
      Object.entries(renamed.order).reverse(),
    ) as Facts["order"];
    renamed.materials.unshift({ quantity: "8", lot: null, itemId: "bolt" });
    expect(sameFacts(before, renamed)).toBe(true);
    const changed = facts();
    changed.materials = [{ itemId: "steel", lot: "L-2", quantity: "20" }];
    expect(sameFacts(facts(), changed)).toBe(false);
  });

  it("forgives people who are gone, not work that someone else did", () => {
    const before = facts();
    const [cut] = before.operations;
    cut?.time.push({ userId: "ben", kind: "labour", seconds: 600 });
    // Both accounts are gone: their hours are one line without a name.
    const gone = facts();
    const [left] = gone.operations;
    const [step] = gone.steps;
    if (!left || !step) throw new Error("No facts");
    left.finishedBy = null;
    left.time = [{ userId: null, kind: "labour", seconds: 4200 }];
    step.userId = null;
    expect(sameFacts(before, gone)).toBe(true);
    left.time = [{ userId: null, kind: "labour", seconds: 4300 }];
    expect(sameFacts(before, gone)).toBe(false);

    const other = facts();
    const [redone] = other.steps;
    if (redone) redone.userId = "ben";
    expect(sameFacts(facts(), other)).toBe(false);
  });
});

describe("recordChanges", () => {
  it("finds nothing between equal records", () => {
    expect(recordChanges(facts(), facts())).toEqual([]);
  });

  it("says what was added, changed and taken away, in order", () => {
    const after = facts();
    after.order.completed = "10";
    after.operations[0]?.time.push({
      userId: null,
      kind: "machine",
      seconds: 60,
    });
    const [step] = after.steps;
    if (step) step.value = 6;
    after.materials = [{ itemId: "steel", lot: "L-2", quantity: "20" }];
    expect(recordChanges(facts(), after)).toEqual([
      {
        section: "order",
        subject: "WO-1",
        field: "completed",
        before: "9",
        after: "10",
      },
      {
        section: "time",
        subject: "Cut",
        field: "machineSeconds",
        before: null,
        after: "60",
      },
      {
        section: "step",
        subject: "Cut · Width",
        field: "answer",
        before: "5",
        after: "6",
      },
      {
        section: "material",
        subject: "ST · L-1",
        field: "quantity",
        before: "20",
        after: null,
      },
      {
        section: "material",
        subject: "ST · L-2",
        field: "quantity",
        before: null,
        after: "20",
      },
    ]);
  });
});

describe("the printed record", () => {
  const record = {
    version: 2,
    status: "confirmed" as const,
    correctionReason: "Wrong lot",
    createdAt: new Date("2026-12-03T08:00:00Z"),
    reviewedAt: null,
    confirmedAt: new Date("2026-12-03T09:00:00Z"),
    createdByName: "Asha",
    reviewedByName: null,
    confirmedByName: null,
    changes: [],
  };

  it("leaves out empty tables and prints the frozen names", () => {
    const spec = recordPdfSpec({ ...record, facts: facts() });
    const headings = spec.blocks.flatMap((block) =>
      block.type === "heading" ? [block.text.t] : [],
    );
    expect(headings).toEqual([
      "production:records.sections.operation",
      "production:records.sections.time",
      "production:records.sections.step",
      "production:records.sections.material",
      "production:records.checked",
    ]);
    const text = JSON.stringify(spec);
    expect(text).toContain("ST · Steel");
    expect(text).toContain("5 mm");
    expect(text).toContain("production:records.removedPerson");
    expect(text).not.toMatch(/cost|rate|price|amount/i);
    expect(spec.fileName).toBe("production-record-WO-1-v2");
  });
});
