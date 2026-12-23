import { describe, expect, it } from "vitest";
import {
  type BillableRow,
  type BillingWords,
  billingLines,
  minorString,
} from "../../../apps/api/src/costing/billing";

const words: BillingWords = {
  time: ({ project, person }) => `${project}: ${person}`,
  timeHours: ({ project, person, hours }) => `${project}: ${person} ${hours} h`,
  expense: ({ project, description, date }) =>
    `${project}: ${description} ${date}`,
  someone: "someone",
};

const row = (over: Partial<BillableRow>): BillableRow => ({
  id: "r",
  projectId: "p1",
  projectName: "Pump",
  sourceType: "time_entry",
  userId: "u1",
  userName: "Ada",
  seconds: 3600,
  billRateMinor: 9000,
  billAmountMinor: 9000,
  description: null,
  entryDate: "2026-12-01",
  ...over,
});

describe("billing lines", () => {
  it("writes minor units as decimals", () => {
    expect(minorString(12345, 2)).toBe("123.45");
    expect(minorString(-5, 2)).toBe("-0.05");
    expect(minorString(7, 0)).toBe("7");
    expect(minorString(1234, 3)).toBe("1.234");
  });

  it("groups time per person and rate, and gives each expense a line", () => {
    const projects = billingLines(
      [
        row({ id: "a" }),
        row({ id: "b", seconds: 1800, billAmountMinor: 4500 }),
        row({
          id: "c",
          sourceType: "expense",
          userId: "u1",
          seconds: null,
          billRateMinor: null,
          billAmountMinor: 2599,
          description: "Gaskets",
        }),
      ],
      2,
      words,
    );
    expect(projects).toHaveLength(1);
    expect(projects[0]?.rowIds).toEqual(["a", "b", "c"]);
    expect(projects[0]?.lines).toEqual([
      {
        kind: "expense",
        description: "Pump: Gaskets 2026-12-01",
        quantity: "1",
        unitPrice: "25.99",
      },
      {
        kind: "time",
        description: "Pump: Ada",
        quantity: "1.50",
        unitPrice: "90.00",
      },
    ]);
  });

  it("bills the amount on one line when hours at the rate don't come to it", () => {
    // 20 minutes at 90.00 is 30.00, but 0.33 h at 90.00 is 29.70.
    const [project] = billingLines(
      [row({ seconds: 1200, billAmountMinor: 3000 })],
      2,
      words,
    );
    expect(project?.lines).toEqual([
      {
        kind: "time",
        description: "Pump: Ada 0.33 h",
        quantity: "1",
        unitPrice: "30.00",
      },
    ]);
  });

  it("takes back a corrected row and drops what comes to nothing", () => {
    const [project] = billingLines(
      [
        // A billed hour was corrected: its reversal and the new row.
        row({ id: "rev", seconds: -3600, billAmountMinor: -9000 }),
        row({ id: "new", seconds: 3600, billAmountMinor: 9000 }),
        row({
          id: "x",
          sourceType: "expense",
          billAmountMinor: -1000,
          description: "Taxi",
        }),
      ],
      2,
      words,
    );
    expect(project?.rowIds).toEqual(["rev", "new", "x"]);
    expect(project?.lines).toEqual([
      {
        kind: "expense",
        description: "Pump: Taxi 2026-12-01",
        quantity: "1",
        unitPrice: "-10.00",
      },
    ]);
  });

  it("names a removed person, and sorts projects by name", () => {
    const projects = billingLines(
      [
        row({
          id: "z",
          projectId: "p2",
          projectName: "Valve",
          userId: null,
          userName: null,
        }),
        row({ id: "y" }),
      ],
      2,
      words,
    );
    expect(projects.map((project) => project.projectName)).toEqual([
      "Pump",
      "Valve",
    ]);
    expect(projects[1]?.lines[0]?.description).toBe("Valve: someone");
  });
});
