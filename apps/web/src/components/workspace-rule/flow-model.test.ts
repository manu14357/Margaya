import { describe, expect, it } from "vitest";
import type { WorkspaceRuleFlow } from "@/fetchers/workspace-rule/workspace-rules";
import {
  asList,
  emptyFlow,
  flowActions,
  flowShapeIssues,
  insertStep,
  linearFlow,
  maxWaitAmount,
  parseWait,
  removeStep,
  slotOf,
  waitMinutes,
  waitParts,
} from "./flow-model";
import { draftIssues, draftToInput, emptyDraft } from "./rule-model";

const notify = { type: "notify" as const, userIds: ["u1"] };
const urgent = {
  type: "set_task_priority" as const,
  priority: "urgent" as const,
};

describe("flow model", () => {
  it("adds a first step, then one after it", () => {
    const first = insertStep(
      emptyFlow(),
      { parent: null, branch: "next" },
      { kind: "action", action: notify },
    );
    expect(first.flow.start).toBe(first.id);
    const second = insertStep(
      first.flow,
      { parent: first.id, branch: "next" },
      { kind: "action", action: urgent },
    );
    expect(flowActions(second.flow)).toEqual([notify, urgent]);
    expect(flowShapeIssues(second.flow)).toEqual([]);
  });

  it("puts what came after a new condition on its Yes path", () => {
    const flow = linearFlow([notify]);
    const { flow: next, id } = insertStep(
      flow,
      { parent: null, branch: "next" },
      { kind: "condition", condition: { type: "has_task" } },
    );
    const condition = next.nodes.find((node) => node.id === id);
    expect(next.start).toBe(id);
    expect(condition).toMatchObject({ kind: "condition", yes: "a1", no: null });
    expect(slotOf(next, "a1")).toEqual({ parent: id, branch: "yes" });
  });

  it("removes a step and keeps what came after it", () => {
    const flow = linearFlow([notify, urgent]);
    const removed = removeStep(flow, "a1");
    expect(removed.start).toBe("a2");
    expect(flowActions(removed)).toEqual([urgent]);
  });

  it("removes a condition with its No path", () => {
    let flow: WorkspaceRuleFlow = linearFlow([notify]);
    const condition = insertStep(
      flow,
      { parent: null, branch: "next" },
      { kind: "condition", condition: { type: "has_task" } },
    );
    flow = insertStep(
      condition.flow,
      { parent: condition.id, branch: "no" },
      { kind: "action", action: urgent },
    ).flow;
    expect(flowActions(flow)).toEqual([notify, urgent]);
    const removed = removeStep(flow, condition.id);
    expect(removed.start).toBe("a1");
    expect(flowActions(removed)).toEqual([notify]);
    expect(removed.nodes).toHaveLength(1);
  });

  it("goes back to a list only when it is a plain chain", () => {
    expect(asList(linearFlow([notify, urgent]))).toEqual([notify, urgent]);
    const waited = insertStep(
      linearFlow([notify]),
      { parent: "a1", branch: "next" },
      { kind: "wait", minutes: 60 },
    ).flow;
    expect(asList(waited)).toBeNull();
  });

  it("never gives a step the id of one that was removed", () => {
    const slot = { parent: null, branch: "next" } as const;
    const ids = new Set<string>();
    for (let index = 0; index < 50; index += 1) {
      const added = insertStep(
        emptyFlow(),
        slot,
        index % 2
          ? { kind: "wait", minutes: 60 }
          : { kind: "action", action: notify },
      );
      expect(added.id).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
      ids.add(added.id);
    }
    expect(ids.size).toBe(50);
  });

  it("takes only a wait that can be saved from what is typed", () => {
    expect(parseWait("90", "minutes")).toBe(90);
    expect(parseWait("30", "days")).toBe(30 * 24 * 60);
    for (const text of ["", " ", "0", "-1", "1.5", "x"]) {
      expect(parseWait(text, "hours")).toBeNull();
    }
    expect(parseWait("31", "days")).toBeNull();
    expect(maxWaitAmount("hours")).toBe(720);
  });

  it("reads waits in whole units", () => {
    expect(waitParts(2880)).toEqual({ amount: 2, unit: "days" });
    expect(waitParts(120)).toEqual({ amount: 2, unit: "hours" });
    expect(waitParts(45)).toEqual({ amount: 45, unit: "minutes" });
    expect(waitMinutes(3, "days")).toBe(4320);
    expect(waitMinutes(0, "hours")).toBe(1);
    expect(waitMinutes(99, "days")).toBe(30 * 24 * 60);
  });
});

describe("canvas drafts", () => {
  it("send the flow, not the actions", () => {
    const draft = {
      ...emptyDraft(),
      name: "Tell lead",
      flow: linearFlow([
        { type: "notify" as const, userIds: ["u1"], message: "" },
      ]),
    };
    expect(draftIssues(draft)).toEqual([]);
    const input = draftToInput(draft);
    expect(input.actions).toBeUndefined();
    expect(input.flow?.nodes[0]).toMatchObject({
      action: { type: "notify", userIds: ["u1"] },
    });
  });

  it("block an empty canvas, an unfilled condition and an assign without people", () => {
    const empty = { ...emptyDraft(), name: "x", flow: emptyFlow() };
    expect(draftIssues(empty)).toContain("actions");
    const condition = insertStep(
      linearFlow([{ type: "assign_task" as const, userIds: [] }]),
      { parent: null, branch: "next" },
      { kind: "condition", condition: { type: "title_contains", text: " " } },
    ).flow;
    const issues = draftIssues({ ...emptyDraft(), name: "x", flow: condition });
    expect(issues).toContain("condition");
    expect(issues).toContain("assignees");
  });

  it("send a list rule's actions with flow null", () => {
    const input = draftToInput({
      ...emptyDraft(),
      name: "List",
      actions: [notify],
    });
    expect(input.flow).toBeNull();
    expect(input.actions).toEqual([notify]);
  });
});
