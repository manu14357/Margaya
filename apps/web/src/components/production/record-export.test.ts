import { describe, expect, it } from "vitest";
import type { RecordFacts } from "@/fetchers/production/costs";
import { RECORD_SECTIONS, recordCsv } from "./record-export";

const facts = {
  order: {
    number: "WO-1",
    itemId: "i1",
    quantity: "4",
    scrapAllowance: "0",
    completed: "4",
    scrapped: "0",
    received: "4",
    reference: null,
    customer: "=Studio North",
    startedAt: "2026-12-01T08:00:00.000Z",
    completedAt: null,
  },
  operations: [
    {
      id: "o1",
      name: "Weld",
      workCenterId: "wc1",
      status: "done",
      target: "4",
      good: "4",
      scrapped: "0",
      reworked: "0",
      startedAt: "2026-12-01T08:00:00.000Z",
      finishedAt: "2026-12-01T09:00:00.000Z",
      finishedBy: "u1",
      shortReason: null,
      time: [],
    },
  ],
  reports: [
    {
      operationId: "o1",
      kind: "rework",
      reason: "Porous",
      quantity: "1",
      lot: null,
      userId: "u1",
      at: "2026-12-01T08:45:00.000Z",
    },
  ],
  steps: [
    {
      id: "s1",
      operationId: "o1",
      label: "Seam checked",
      unit: null,
      lot: null,
      value: true,
      file: false,
      passed: true,
      note: null,
      userId: "u1",
      at: "2026-12-01T08:30:00.000Z",
    },
  ],
  inspections: [
    {
      operationId: "o1",
      name: "Final",
      status: "completed",
      outcome: "pass",
      userId: "u1",
      at: "2026-12-01T09:00:00.000Z",
    },
  ],
  instructions: [],
  materials: [{ itemId: "i2", lot: "L-7", quantity: "8" }],
  output: [],
  names: {
    people: { u1: "Quinn Ashford" },
    items: {
      i1: { number: "IT-1", revision: "A", name: "Frame", unit: "EA" },
      i2: { number: "IT-2", revision: "", name: "Steel tube", unit: "m" },
    },
    workCenters: { wc1: "Welding cell" },
  },
} as unknown as RecordFacts;

const labels = {
  header: ["Section", "Operation", "What", "Value", "Lot", "Person", "When"],
  section: Object.fromEntries(RECORD_SECTIONS.map((s) => [s, `#${s}`])),
  field: (name: string) => `~${name}`,
  report: { good: "Good", scrap: "Scrap", rework: "Rework" },
  inspection: (outcome: string | null) => (outcome ? "Passed" : "Open"),
  yes: "Yes",
  no: "No",
} as unknown as Parameters<typeof recordCsv>[1];

describe("a production record as CSV", () => {
  it("has one row per fact, names instead of ids, and no formulas", () => {
    const text = recordCsv(facts, labels);
    expect(text.startsWith("\uFEFF")).toBe(true);
    const lines = text.slice(1).trim().split("\r\n");
    expect(lines[0]).toBe(
      '"Section","Operation","What","Value","Lot","Person","When"',
    );
    expect(lines).toContain('"#order","","~item","IT-1 A Frame","","",""');
    expect(lines).toContain('"#order","","~quantity","4 EA","","",""');
    // A customer typed as a formula stays text.
    expect(lines).toContain(
      '"#order","","~customer","\'=Studio North","","",""',
    );
    expect(lines).toContain(
      '"#operation","Weld","Welding cell","4 / 4","","Quinn Ashford","2026-12-01T09:00:00.000Z"',
    );
    expect(lines).toContain(
      '"#step","Weld","Seam checked","Yes","","Quinn Ashford","2026-12-01T08:30:00.000Z"',
    );
    expect(lines).toContain(
      '"#material","","IT-2 Steel tube","8 m","L-7","",""',
    );
    // Kinds and results are words, not the codes the API keeps.
    expect(lines).toContain(
      '"#report","Weld","Rework: Porous","1","","Quinn Ashford","2026-12-01T08:45:00.000Z"',
    );
    expect(lines).toContain(
      '"#inspection","Weld","Final","Passed","","Quinn Ashford","2026-12-01T09:00:00.000Z"',
    );
    // Empty order fields are left out.
    expect(text).not.toContain("~reference");
    expect(text).not.toContain("~completedAt");
  });
});
