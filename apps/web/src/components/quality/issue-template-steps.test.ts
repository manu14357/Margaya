import { describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/queries/workspace-users/use-get-workspace-users", () => ({
  default: () => ({ data: [] }),
}));
vi.mock("@/components/ai/agents/use-agent-ids", () => ({
  useActiveWorkspaceAgentIds: () => new Set<string>(),
}));

const { actionsBody, dueDaysValid, moveRow } = await import(
  "./issue-template-steps"
);

describe("NCR template steps", () => {
  it("moves a row one place and stays inside the list", () => {
    expect(moveRow(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveRow(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moveRow(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moveRow(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });

  it("takes whole days from 0 to 365, or nothing", () => {
    expect(dueDaysValid("")).toBe(true);
    expect(dueDaysValid(" 7 ")).toBe(true);
    expect(dueDaysValid("0")).toBe(true);
    expect(dueDaysValid("365")).toBe(true);
    expect(dueDaysValid("366")).toBe(false);
    expect(dueDaysValid("1.5")).toBe(false);
    expect(dueDaysValid("-1")).toBe(false);
  });

  it("sends the rows with a title, in order", () => {
    expect(
      actionsBody([
        {
          key: "1",
          kind: "containment",
          title: " Quarantine ",
          dueInDays: "0",
        },
        { key: "2", kind: "root_cause", title: "  ", dueInDays: "3" },
        { key: "3", kind: "verification", title: "Check", dueInDays: "" },
      ]),
    ).toEqual([
      { kind: "containment", title: "Quarantine", dueInDays: 0 },
      { kind: "verification", title: "Check", dueInDays: null },
    ]);
  });
});
