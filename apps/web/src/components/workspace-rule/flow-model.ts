import type {
  WorkspaceRuleAction,
  WorkspaceRuleCondition,
  WorkspaceRuleFlow,
  WorkspaceRuleStep,
} from "@/fetchers/workspace-rule/workspace-rules";

// The automation canvas's tree, kept apart from the components so it can be
// tested without rendering. The API checks the same shape again
// (workspace-rule/flow.ts): one way into each step, nothing back to the
// first step, every step reachable, at least one action.

export const MAX_FLOW_STEPS = 40;
export const MAX_FLOW_ACTIONS = 20;
export const MAX_WAIT_MINUTES = 30 * 24 * 60;

export type Branch = "next" | "yes" | "no";
/** Where a new step goes: after a step (on one of its exits) or first. */
export type Slot = { parent: string | null; branch: Branch };

export const CONDITION_TYPES = [
  "project_in",
  "title_contains",
  "has_task",
  "task_priority_is",
  "weekday_is",
] as const satisfies readonly WorkspaceRuleCondition["type"][];

export const CONDITION_LABEL_KEYS = {
  project_in: "workspaceRules:canvas.conditions.project_in",
  title_contains: "workspaceRules:canvas.conditions.title_contains",
  has_task: "workspaceRules:canvas.conditions.has_task",
  task_priority_is: "workspaceRules:canvas.conditions.task_priority_is",
  weekday_is: "workspaceRules:canvas.conditions.weekday_is",
} as const satisfies Record<WorkspaceRuleCondition["type"], string>;

export function emptyFlow(): WorkspaceRuleFlow {
  return { start: null, nodes: [] };
}

/** A list rule's actions as a canvas: one after another. */
export function linearFlow(
  actions: readonly WorkspaceRuleAction[],
): WorkspaceRuleFlow {
  const nodes: WorkspaceRuleStep[] = actions.map((action, index) => ({
    kind: "action",
    id: `a${index + 1}`,
    action,
    next: index + 1 < actions.length ? `a${index + 2}` : null,
  }));
  return { start: nodes[0]?.id ?? null, nodes };
}

export function stepById(
  flow: WorkspaceRuleFlow,
  id: string | null | undefined,
): WorkspaceRuleStep | undefined {
  return id ? flow.nodes.find((node) => node.id === id) : undefined;
}

/** Where a slot leads now. */
export function slotTarget(flow: WorkspaceRuleFlow, slot: Slot): string | null {
  if (slot.parent === null) return flow.start;
  const parent = stepById(flow, slot.parent);
  if (!parent) return null;
  if (parent.kind === "condition") {
    return (slot.branch === "no" ? parent.no : parent.yes) ?? null;
  }
  return parent.next ?? null;
}

function pointSlot(
  flow: WorkspaceRuleFlow,
  slot: Slot,
  target: string | null,
): WorkspaceRuleFlow {
  if (slot.parent === null) return { ...flow, start: target };
  return {
    ...flow,
    nodes: flow.nodes.map((node) => {
      if (node.id !== slot.parent) return node;
      if (node.kind === "condition") {
        return slot.branch === "no"
          ? { ...node, no: target }
          : { ...node, yes: target };
      }
      return { ...node, next: target };
    }),
  };
}

/**
 * A step id that was never used, also not by a step deleted since: a run that
 * waits finds its place by id, and must not go on at another step.
 */
export function newStepId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `s${hex.join("")}`;
}

export type NewStep =
  | { kind: "action"; action: WorkspaceRuleAction }
  | { kind: "condition"; condition: WorkspaceRuleCondition }
  | { kind: "wait"; minutes: number };

/**
 * Puts a step into a slot. What the slot led to goes on after the new step
 * (on a new condition's Yes path). Returns the flow and the new id.
 */
export function insertStep(
  flow: WorkspaceRuleFlow,
  slot: Slot,
  step: NewStep,
): { flow: WorkspaceRuleFlow; id: string } {
  const id = newStepId();
  const after = slotTarget(flow, slot);
  const node: WorkspaceRuleStep =
    step.kind === "condition"
      ? {
          kind: "condition",
          id,
          condition: step.condition,
          yes: after,
          no: null,
        }
      : step.kind === "wait"
        ? { kind: "wait", id, minutes: step.minutes, next: after }
        : { kind: "action", id, action: step.action, next: after };
  const withNode = { ...flow, nodes: [...flow.nodes, node] };
  return { flow: pointSlot(withNode, slot, id), id };
}

/** The step and everything after it. */
export function subtreeIds(
  flow: WorkspaceRuleFlow,
  id: string | null | undefined,
): Set<string> {
  const out = new Set<string>();
  const visit = (current: string | null | undefined) => {
    if (!current || out.has(current)) return;
    const node = stepById(flow, current);
    if (!node) return;
    out.add(current);
    if (node.kind === "condition") {
      visit(node.yes);
      visit(node.no);
    } else visit(node.next);
  };
  visit(id);
  return out;
}

/** The slot that leads to a step. */
export function slotOf(flow: WorkspaceRuleFlow, id: string): Slot | null {
  if (flow.start === id) return { parent: null, branch: "next" };
  for (const node of flow.nodes) {
    if (node.kind === "condition") {
      if (node.yes === id) return { parent: node.id, branch: "yes" };
      if (node.no === id) return { parent: node.id, branch: "no" };
    } else if (node.next === id) {
      return { parent: node.id, branch: "next" };
    }
  }
  return null;
}

/**
 * Takes a step out. What came after it moves up; for a condition that is
 * its Yes path, and its No path goes with it.
 */
export function removeStep(
  flow: WorkspaceRuleFlow,
  id: string,
): WorkspaceRuleFlow {
  const node = stepById(flow, id);
  const slot = slotOf(flow, id);
  if (!node || !slot) return flow;
  const keep = (node.kind === "condition" ? node.yes : node.next) ?? null;
  const drop =
    node.kind === "condition" ? subtreeIds(flow, node.no) : new Set<string>();
  drop.add(id);
  const pointed = pointSlot(flow, slot, keep);
  return {
    ...pointed,
    nodes: pointed.nodes.filter((entry) => !drop.has(entry.id)),
  };
}

export function replaceStep(
  flow: WorkspaceRuleFlow,
  step: WorkspaceRuleStep,
): WorkspaceRuleFlow {
  return {
    ...flow,
    nodes: flow.nodes.map((node) => (node.id === step.id ? step : node)),
  };
}

/** The actions in walk order (Yes before No). */
export function flowActions(flow: WorkspaceRuleFlow): WorkspaceRuleAction[] {
  const out: WorkspaceRuleAction[] = [];
  const seen = new Set<string>();
  const visit = (id: string | null | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    const node = stepById(flow, id);
    if (!node) return;
    if (node.kind === "action") out.push(node.action);
    if (node.kind === "condition") {
      visit(node.yes);
      visit(node.no);
    } else visit(node.next);
  };
  visit(flow.start);
  return out;
}

/**
 * The list a canvas stands for, when it is only actions one after another
 * (at most five); null when it has conditions or waits.
 */
export function asList(flow: WorkspaceRuleFlow): WorkspaceRuleAction[] | null {
  if (flow.nodes.some((node) => node.kind !== "action")) return null;
  const actions = flowActions(flow);
  if (actions.length !== flow.nodes.length || actions.length > 5) return null;
  return actions;
}

export type FlowIssue = "empty" | "tooMany" | "tooManyActions" | "shape";

/** The canvas's shape problems; the API refuses the same. */
export function flowShapeIssues(flow: WorkspaceRuleFlow): FlowIssue[] {
  const issues = new Set<FlowIssue>();
  const actions = flow.nodes.filter((node) => node.kind === "action").length;
  if (actions === 0) issues.add("empty");
  if (actions > MAX_FLOW_ACTIONS) issues.add("tooManyActions");
  if (flow.nodes.length > MAX_FLOW_STEPS) issues.add("tooMany");
  if (flow.nodes.length > 0) {
    const reached = subtreeIds(flow, flow.start);
    if (reached.size !== flow.nodes.length) issues.add("shape");
  }
  return [...issues];
}

export type WaitUnit = "minutes" | "hours" | "days";

const UNIT_MINUTES = { minutes: 1, hours: 60, days: 24 * 60 } as const;

/** The most a wait may be in a unit (30 days). */
export function maxWaitAmount(unit: WaitUnit): number {
  return MAX_WAIT_MINUTES / UNIT_MINUTES[unit];
}

/** Minutes for what was typed, or null while it is no time we can save. */
export function parseWait(text: string, unit: WaitUnit): number | null {
  const amount = Number(text);
  if (text.trim() === "" || !Number.isInteger(amount)) return null;
  if (amount < 1 || amount > maxWaitAmount(unit)) return null;
  return amount * UNIT_MINUTES[unit];
}

/** A wait in the largest whole unit: 2880 minutes reads "2 days". */
export function waitParts(minutes: number): {
  amount: number;
  unit: WaitUnit;
} {
  if (minutes % (24 * 60) === 0) {
    return { amount: minutes / (24 * 60), unit: "days" };
  }
  if (minutes % 60 === 0) return { amount: minutes / 60, unit: "hours" };
  return { amount: minutes, unit: "minutes" };
}

export function waitMinutes(amount: number, unit: WaitUnit): number {
  return Math.max(
    1,
    Math.min(MAX_WAIT_MINUTES, Math.round(amount) * UNIT_MINUTES[unit] || 1),
  );
}

export function newCondition(
  type: WorkspaceRuleCondition["type"],
): WorkspaceRuleCondition {
  switch (type) {
    case "project_in":
      return { type, projectIds: [] };
    case "title_contains":
      return { type, text: "" };
    case "has_task":
      return { type };
    case "task_priority_is":
      return { type, priorities: ["high", "urgent"] };
    case "weekday_is":
      return { type, days: [1, 2, 3, 4, 5] };
  }
}

/** Whether a condition is filled in enough to save. */
export function conditionComplete(condition: WorkspaceRuleCondition): boolean {
  switch (condition.type) {
    case "project_in":
      return condition.projectIds.length > 0;
    case "title_contains":
      return condition.text.trim().length > 0;
    case "task_priority_is":
      return condition.priorities.length > 0;
    case "weekday_is":
      return condition.days.length > 0;
    case "has_task":
      return true;
  }
}
