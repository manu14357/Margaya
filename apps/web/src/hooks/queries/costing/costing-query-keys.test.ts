import { describe, expect, it } from "vitest";
import { costingKeys, isProjectCostQuery } from "./costing-query-keys";

describe("costing query keys", () => {
  it("keeps every costing query under its workspace", () => {
    const prefix = costingKeys.workspace("ws-1");
    for (const key of [
      costingKeys.settings("ws-1"),
      costingKeys.rates("ws-1"),
      costingKeys.projects("ws-1"),
      costingKeys.projectSummary("ws-1", "p-1"),
      costingKeys.projectEntries("ws-1", "p-1", { offset: 0 }),
      costingKeys.task("ws-1", "t-1"),
      costingKeys.expenses("ws-1", {}),
      costingKeys.exports("ws-1"),
      costingKeys.lockPreview("ws-1", "2026-01-31"),
    ]) {
      expect(key.slice(0, prefix.length)).toEqual(prefix);
    }
  });

  it("matches a project's cost queries for COSTS_CHANGED", () => {
    expect(
      isProjectCostQuery(costingKeys.projectSummary("ws-1", "p-1"), "p-1"),
    ).toBe(true);
    expect(
      isProjectCostQuery(costingKeys.projectSummary("ws-1", "p-2"), "p-1"),
    ).toBe(false);
    expect(isProjectCostQuery(costingKeys.task("ws-1", "t-1"), "p-1")).toBe(
      true,
    );
    expect(isProjectCostQuery(costingKeys.projects("ws-1"), "p-1")).toBe(true);
    expect(isProjectCostQuery(costingKeys.rates("ws-1"), "p-1")).toBe(false);
    expect(isProjectCostQuery(["tasks", "p-1"], "p-1")).toBe(false);
  });
});
