import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import {
  conditionHolds,
  isoWeekday,
} from "../../../apps/api/src/workspace-rule/conditions";
import {
  flowActions,
  flowIssues,
  linearFlow,
  type WorkspaceFlow,
  walkFlow,
  workspaceFlowSchema,
} from "../../../apps/api/src/workspace-rule/flow";

// The canvas of a workspace rule: its shape checks, the order of its
// actions, and the walk (conditions, waits, failures that do not stop it).

const notify = { type: "notify", userIds: ["u1"] } as const;
const priority = { type: "set_task_priority", priority: "urgent" } as const;

const branching: WorkspaceFlow = {
  start: "c1",
  nodes: [
    {
      kind: "condition",
      id: "c1",
      condition: { type: "title_contains", text: "burr" },
      yes: "a1",
      no: "w1",
    },
    { kind: "action", id: "a1", action: priority, next: null },
    { kind: "wait", id: "w1", minutes: 60, next: "a2" },
    { kind: "action", id: "a2", action: notify, next: null },
  ],
};

describe("flowIssues", () => {
  it("accepts a tree", () => {
    expect(flowIssues(branching)).toEqual([]);
    expect(workspaceFlowSchema.safeParse(branching).success).toBe(true);
  });

  it("refuses an empty canvas and a canvas without actions", () => {
    expect(flowIssues({ start: null, nodes: [] })).toEqual([
      "flow: add at least one action",
    ]);
    expect(
      flowIssues({
        start: "w",
        nodes: [{ kind: "wait", id: "w", minutes: 5, next: null }],
      }),
    ).toContain("flow: add at least one action");
  });

  it("refuses loops, shared steps, missing and unreachable steps", () => {
    const loop: WorkspaceFlow = {
      start: "a",
      nodes: [
        { kind: "action", id: "a", action: notify, next: "b" },
        { kind: "action", id: "b", action: notify, next: "a" },
      ],
    };
    expect(flowIssues(loop)).toContain(
      "flow: no step may lead back to the first step",
    );
    const shared: WorkspaceFlow = {
      start: "c",
      nodes: [
        {
          kind: "condition",
          id: "c",
          condition: { type: "has_task" },
          yes: "a",
          no: "a",
        },
        { kind: "action", id: "a", action: notify, next: null },
      ],
    };
    expect(flowIssues(shared)).toContain(
      "flow: step a has more than one way in",
    );
    const missing: WorkspaceFlow = {
      start: "a",
      nodes: [{ kind: "action", id: "a", action: notify, next: "zz" }],
    };
    expect(flowIssues(missing)).toContain(
      "flow: step a leads to a missing step",
    );
    const orphan: WorkspaceFlow = {
      start: "a",
      nodes: [
        { kind: "action", id: "a", action: notify, next: null },
        { kind: "action", id: "b", action: notify, next: null },
      ],
    };
    expect(flowIssues(orphan)).toContain("flow: some steps cannot be reached");
    const twice: WorkspaceFlow = {
      start: "a",
      nodes: [
        { kind: "action", id: "a", action: notify, next: null },
        { kind: "action", id: "a", action: notify, next: null },
      ],
    };
    expect(flowIssues(twice)).toContain("flow: step a appears twice");
  });

  it("caps waits at 30 days in the schema", () => {
    const tooLong = {
      start: "w",
      nodes: [{ kind: "wait", id: "w", minutes: 30 * 24 * 60 + 1 }],
    };
    expect(workspaceFlowSchema.safeParse(tooLong).success).toBe(false);
  });
});

describe("flowActions and linearFlow", () => {
  it("lists actions yes before no", () => {
    expect(flowActions(branching)).toEqual([priority, notify]);
  });

  it("turns a list into a chain and back", () => {
    const flow = linearFlow([notify, priority]);
    expect(flow.start).toBe("a1");
    expect(flowIssues(flow)).toEqual([]);
    expect(flowActions(flow)).toEqual([notify, priority]);
    expect(linearFlow([])).toEqual({ start: null, nodes: [] });
  });
});

describe("walkFlow", () => {
  it("takes the yes path", async () => {
    const runAction = vi.fn(async () => ({ status: "applied" as const }));
    const result = await walkFlow(branching, branching.start, {
      runAction,
      checkCondition: async () => true,
    });
    expect(result.wait).toBeNull();
    expect(result.steps.map((step) => [step.node, step.status])).toEqual([
      ["c1", "yes"],
      ["a1", "applied"],
    ]);
    expect(runAction).toHaveBeenCalledWith(priority);
  });

  it("stops at a wait and goes on from its next step", async () => {
    const runAction = vi.fn(async () => ({ status: "applied" as const }));
    const first = await walkFlow(branching, branching.start, {
      runAction,
      checkCondition: async () => false,
    });
    expect(first.wait).toEqual({ nodeId: "a2", minutes: 60 });
    expect(first.steps.map((step) => step.status)).toEqual(["no", "waiting"]);
    expect(runAction).not.toHaveBeenCalled();
    const second = await walkFlow(branching, "a2", {
      runAction,
      checkCondition: async () => false,
    });
    expect(second.wait).toBeNull();
    expect(second.steps).toEqual([
      { node: "a2", kind: "action", type: "notify", status: "applied" },
    ]);
  });

  it("goes on after a failing action and treats a broken condition as no", async () => {
    const flow = linearFlow([notify, priority]);
    const result = await walkFlow(flow, flow.start, {
      runAction: async (action) =>
        action.type === "notify"
          ? { status: "failed", error: "NOT_ALLOWED" }
          : { status: "applied" },
      checkCondition: async () => true,
    });
    expect(result.steps.map((step) => step.status)).toEqual([
      "failed",
      "applied",
    ]);
    const broken = await walkFlow(branching, branching.start, {
      runAction: async () => ({ status: "applied" }),
      checkCondition: async () => {
        throw new Error("boom");
      },
    });
    expect(broken.steps[0]).toMatchObject({
      status: "no",
      error: "CONDITION_FAILED",
    });
  });

  it("ends quietly at a wait with nothing after it", async () => {
    const flow: WorkspaceFlow = {
      start: "a",
      nodes: [
        { kind: "action", id: "a", action: notify, next: "w" },
        { kind: "wait", id: "w", minutes: 10, next: null },
      ],
    };
    const result = await walkFlow(flow, "a", {
      runAction: async () => ({ status: "applied" }),
      checkCondition: async () => true,
    });
    expect(result.wait).toBeNull();
    expect(result.steps).toHaveLength(1);
  });
});

describe("conditions", () => {
  const record = {
    title: "Burr on flange",
    projectIds: ["p1"],
    task: { id: "t1", projectId: "p1", title: "x" },
  };
  const facts = { record, today: "2026-12-12", taskPriority: "high" };

  it("checks each condition type", () => {
    expect(
      conditionHolds({ type: "project_in", projectIds: ["p2", "p1"] }, facts),
    ).toBe(true);
    expect(
      conditionHolds({ type: "project_in", projectIds: ["p2"] }, facts),
    ).toBe(false);
    expect(
      conditionHolds({ type: "title_contains", text: "BURR" }, facts),
    ).toBe(true);
    expect(conditionHolds({ type: "has_task" }, facts)).toBe(true);
    expect(
      conditionHolds(
        { type: "has_task" },
        { ...facts, record: { ...record, task: null } },
      ),
    ).toBe(false);
    expect(
      conditionHolds(
        { type: "task_priority_is", priorities: ["urgent", "high"] },
        facts,
      ),
    ).toBe(true);
    expect(
      conditionHolds(
        { type: "task_priority_is", priorities: ["low"] },
        { ...facts, taskPriority: null },
      ),
    ).toBe(false);
    // 12 December 2026 is a Saturday.
    expect(conditionHolds({ type: "weekday_is", days: [6, 7] }, facts)).toBe(
      true,
    );
    expect(
      conditionHolds({ type: "weekday_is", days: [1, 2, 3, 4, 5] }, facts),
    ).toBe(false);
  });

  it("numbers weekdays the ISO way", () => {
    expect(isoWeekday("2026-12-14")).toBe(1);
    expect(isoWeekday("2026-12-13")).toBe(7);
  });
});
