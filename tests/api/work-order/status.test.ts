import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import { planSeries } from "../../../apps/api/src/work-order/edit";
import {
  actionBetween,
  hasDependencyLoop,
  isUntouched,
  parallelFlags,
  readinessChanges,
  resumeStatus,
  routingDependencies,
} from "../../../apps/api/src/work-order/status";

const operation = (id: string, parallel = false) => ({ id, parallel });

describe("the operations of an order", () => {
  it("wait for the ones before them, parallel ones together", () => {
    const links = routingDependencies([
      operation("cut"),
      operation("weld"),
      operation("paint", true),
      operation("pack"),
    ]);
    expect(links).toEqual([
      { operationId: "weld", dependsOnId: "cut" },
      { operationId: "paint", dependsOnId: "cut" },
      { operationId: "pack", dependsOnId: "weld" },
      { operationId: "pack", dependsOnId: "paint" },
    ]);
    expect(hasDependencyLoop(links)).toBe(false);
    expect(
      hasDependencyLoop([
        ...links,
        { operationId: "cut", dependsOnId: "pack" },
      ]),
    ).toBe(true);
    expect(
      parallelFlags(
        [{ id: "cut" }, { id: "weld" }, { id: "paint" }],
        [
          { operationId: "weld", dependsOnId: "cut" },
          { operationId: "paint", dependsOnId: "cut" },
        ],
      ),
    ).toEqual(
      new Map([
        ["cut", false],
        ["weld", false],
        ["paint", true],
      ]),
    );
    // Links someone drew by hand can't be told by "parallel" alone.
    expect(
      parallelFlags(
        [{ id: "cut" }, { id: "weld" }, { id: "paint" }],
        [{ operationId: "paint", dependsOnId: "cut" }],
      ),
    ).toBeNull();
  });

  it("are ready once everything before them is over", () => {
    const links = [
      { operationId: "weld", dependsOnId: "cut" },
      { operationId: "pack", dependsOnId: "weld" },
    ];
    const rows = [
      { id: "cut", status: "cancelled" as const },
      { id: "weld", status: "waiting" as const },
      { id: "pack", status: "ready" as const },
    ];
    expect(readinessChanges(rows, links, true)).toEqual(
      new Map([
        ["weld", "ready"],
        ["pack", "waiting"],
      ]),
    );
    expect(readinessChanges(rows, links, false)).toEqual(
      new Map([["pack", "waiting"]]),
    );
  });

  it("can go only while nothing happened at them", () => {
    const none = {
      status: "ready" as const,
      startedAt: null,
      goodQuantity: "0.000000",
      scrappedQuantity: "0",
      reworkedQuantity: "0",
    };
    expect(isUntouched(none)).toBe(true);
    expect(isUntouched({ ...none, startedAt: new Date() })).toBe(false);
    expect(isUntouched({ ...none, scrappedQuantity: "1" })).toBe(false);
  });
});

describe("the status of an order", () => {
  it("goes back to where it was paused", () => {
    expect(resumeStatus({ pausedFrom: "in_progress" })).toBe("in_progress");
    expect(resumeStatus({ pausedFrom: null })).toBe("released");
    const paused = { status: "paused", pausedFrom: "released" } as const;
    expect(actionBetween(paused, "released")).toBe("resume");
    expect(actionBetween(paused, "in_progress")).toBeNull();
    expect(
      actionBetween({ status: "closed", pausedFrom: null }, "in_progress"),
    ).toBeNull();
  });
});

describe("a series of orders", () => {
  it("gives the last one what is left, and a date each", () => {
    expect(
      planSeries({
        total: "2.5",
        size: "1",
        firstDueDate: "2027-02-27",
        everyDays: 2,
        leadDays: 1,
      }),
    ).toEqual([
      { quantity: "1", dueDate: "2027-02-27", startDate: "2027-02-26" },
      { quantity: "1", dueDate: "2027-03-01", startDate: "2027-02-28" },
      { quantity: "0.5", dueDate: "2027-03-03", startDate: "2027-03-02" },
    ]);
    const [only] = planSeries({ total: "3", size: "5", everyDays: 7 });
    expect(only).toEqual({ quantity: "3", dueDate: null, startDate: null });
  });

  it("refuses nothing, less than nothing and too many", () => {
    const plan = (total: string, size: string) => () =>
      planSeries({ total, size, everyDays: 7 });
    expect(plan("0", "1")).toThrow();
    expect(plan("5", "0")).toThrow();
    expect(plan("101", "1")).toThrow(/at most 100/);
    expect(plan("100", "1")()).toHaveLength(100);
  });
});
