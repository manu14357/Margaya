import { z } from "../openapi";
import { VALID_PRIORITIES } from "../task/validate-task-fields";
import { type WorkspaceAction, workspaceActionSchema } from "./vocabulary";

// The canvas of a workspace rule: after the trigger, a small tree
// of steps. A condition step splits into a "yes" and a "no" path, a wait
// step pauses the run (workspace_automation_wait) and an action step does
// one of the rule's actions. A rule without a flow runs its actions in
// order, as before, so the list editor and the canvas save to one model.
//
// The tree is plain data checked here, never code: every step has at most
// one way in, nothing points back at the first step, and every step can be
// reached, so a walk always ends. The engine (engine.ts) walks it with the
// rule owner's rights; walkFlow below is pure so it can be tested alone.

/** At most this many steps on one canvas. */
export const MAX_FLOW_NODES = 40;
/** At most this many action steps, across all paths. */
export const MAX_FLOW_ACTIONS = 20;
/** The longest wait: 30 days, in minutes. */
export const MAX_WAIT_MINUTES = 30 * 24 * 60;

const nodeId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,32}$/)
  .openapi({ description: "A step id, unique on the canvas." });
const next = nodeId.nullable().optional();
const id = z.string().min(1).max(64);

export const FLOW_CONDITION_TYPES = [
  "project_in",
  "title_contains",
  "has_task",
  "task_priority_is",
  "weekday_is",
] as const;

export const flowConditionSchema = z
  .discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("project_in"),
      projectIds: z.array(id).min(1).max(50),
    }),
    z.strictObject({
      type: z.literal("title_contains"),
      text: z.string().trim().min(1).max(100),
    }),
    z.strictObject({ type: z.literal("has_task") }),
    z.strictObject({
      type: z.literal("task_priority_is"),
      priorities: z.array(z.enum(VALID_PRIORITIES)).min(1).max(10),
    }),
    z.strictObject({
      type: z.literal("weekday_is"),
      days: z
        .array(z.number().int().min(1).max(7))
        .min(1)
        .max(7)
        .openapi({ description: "ISO weekdays: 1 is Monday, 7 is Sunday." }),
    }),
  ])
  .openapi("WorkspaceRuleCondition", {
    description:
      "project_in: the record belongs to one of these projects; title_contains: its title holds the text (any case); has_task: it has a live task of its own; task_priority_is: its task has one of these priorities; weekday_is: today, in the workspace's time zone, is one of these days.",
  });
export type FlowCondition = z.infer<typeof flowConditionSchema>;

export const flowNodeSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("action"),
      id: nodeId,
      action: workspaceActionSchema,
      next,
    }),
    z.strictObject({
      kind: z.literal("condition"),
      id: nodeId,
      condition: flowConditionSchema,
      yes: next,
      no: next,
    }),
    z.strictObject({
      kind: z.literal("wait"),
      id: nodeId,
      minutes: z.number().int().min(1).max(MAX_WAIT_MINUTES),
      next,
    }),
  ])
  .openapi("WorkspaceRuleStep");
export type FlowNode = z.infer<typeof flowNodeSchema>;

export const workspaceFlowSchema = z
  .strictObject({
    start: nodeId.nullable(),
    nodes: z.array(flowNodeSchema).max(MAX_FLOW_NODES),
  })
  .openapi("WorkspaceRuleFlow", {
    description:
      "The rule's canvas: the first step after the trigger and every step. A condition step goes on with `yes` or `no`, the others with `next`; a missing next ends that path. Each step has at most one way in, nothing leads back to the first step, every step is reachable, and there is at least one action. A wait pauses the run for some minutes (at most 30 days) and goes on even after a restart.",
  });
export type WorkspaceFlow = z.infer<typeof workspaceFlowSchema>;

function exits(node: FlowNode): (string | null | undefined)[] {
  return node.kind === "condition" ? [node.yes, node.no] : [node.next];
}

/** What is wrong with a flow's shape; empty when it can be saved. */
export function flowIssues(flow: WorkspaceFlow): string[] {
  const issues: string[] = [];
  const byId = new Map<string, FlowNode>();
  for (const node of flow.nodes) {
    if (byId.has(node.id)) issues.push(`flow: step ${node.id} appears twice`);
    byId.set(node.id, node);
  }
  if (flow.nodes.length === 0) return ["flow: add at least one action"];
  if (!flow.start || !byId.has(flow.start)) {
    return [...issues, "flow: the first step is missing"];
  }
  const incoming = new Map<string, number>();
  for (const node of flow.nodes) {
    for (const target of exits(node)) {
      if (!target) continue;
      if (!byId.has(target)) {
        issues.push(`flow: step ${node.id} leads to a missing step`);
        continue;
      }
      incoming.set(target, (incoming.get(target) ?? 0) + 1);
    }
  }
  for (const [target, total] of incoming) {
    if (target === flow.start) {
      issues.push("flow: no step may lead back to the first step");
    } else if (total > 1) {
      issues.push(`flow: step ${target} has more than one way in`);
    }
  }
  const reached = new Set<string>();
  const queue = [flow.start];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    if (reached.has(current)) continue;
    reached.add(current);
    const node = byId.get(current);
    if (!node) continue;
    for (const target of exits(node)) {
      if (target && byId.has(target)) queue.push(target);
    }
  }
  if (reached.size < byId.size) {
    issues.push("flow: some steps cannot be reached");
  }
  const actions = flow.nodes.filter((node) => node.kind === "action").length;
  if (actions === 0) issues.push("flow: add at least one action");
  if (actions > MAX_FLOW_ACTIONS) {
    issues.push(`flow: at most ${MAX_FLOW_ACTIONS} actions`);
  }
  return issues;
}

/** The flow's actions, in walk order (yes before no). */
export function flowActions(flow: WorkspaceFlow): WorkspaceAction[] {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const out: WorkspaceAction[] = [];
  const seen = new Set<string>();
  const visit = (nodeIdValue: string | null | undefined) => {
    if (!nodeIdValue || seen.has(nodeIdValue)) return;
    seen.add(nodeIdValue);
    const node = byId.get(nodeIdValue);
    if (!node) return;
    if (node.kind === "action") out.push(node.action);
    for (const target of exits(node)) visit(target);
  };
  visit(flow.start);
  return out;
}

/** The flow a list rule stands for: its actions one after another. */
export function linearFlow(actions: readonly WorkspaceAction[]): WorkspaceFlow {
  const nodes: FlowNode[] = actions.map((action, index) => ({
    kind: "action",
    id: `a${index + 1}`,
    action,
    next: index + 1 < actions.length ? `a${index + 2}` : null,
  }));
  return { start: nodes[0]?.id ?? null, nodes };
}

export type StepStatus =
  | "applied"
  | "unchanged"
  | "failed"
  | "yes"
  | "no"
  | "waiting";

export type StepResult = {
  node: string;
  kind: FlowNode["kind"];
  /** The action or condition type; "wait" for a wait. */
  type: string;
  status: StepStatus;
  error?: string;
};

export type WalkDeps = {
  runAction: (
    action: WorkspaceAction,
  ) => Promise<{ status: "applied" | "unchanged" | "failed"; error?: string }>;
  checkCondition: (condition: FlowCondition) => Promise<boolean>;
};

export type WalkResult = {
  steps: StepResult[];
  /** Set when the walk stopped at a wait with a step after it. */
  wait: { nodeId: string; minutes: number } | null;
};

/** The most steps one walk takes; a valid tree never gets near it. */
const MAX_WALK_STEPS = 100;

/**
 * Walks from a step until a path ends or a wait pauses it. A failing action
 * does not stop the steps after it, as in a list rule.
 */
export async function walkFlow(
  flow: WorkspaceFlow,
  from: string | null,
  deps: WalkDeps,
): Promise<WalkResult> {
  const byId = new Map(flow.nodes.map((node) => [node.id, node]));
  const steps: StepResult[] = [];
  let current = from;
  while (current && steps.length < MAX_WALK_STEPS) {
    const node = byId.get(current);
    if (!node) break;
    if (node.kind === "action") {
      const result = await deps.runAction(node.action);
      steps.push({
        node: node.id,
        kind: "action",
        type: node.action.type,
        status: result.status,
        ...(result.error ? { error: result.error } : {}),
      });
      current = node.next ?? null;
    } else if (node.kind === "condition") {
      let passed = false;
      let error: string | undefined;
      try {
        passed = await deps.checkCondition(node.condition);
      } catch {
        error = "CONDITION_FAILED";
      }
      steps.push({
        node: node.id,
        kind: "condition",
        type: node.condition.type,
        status: passed ? "yes" : "no",
        ...(error ? { error } : {}),
      });
      current = (passed ? node.yes : node.no) ?? null;
    } else {
      if (!node.next) {
        // Nothing after the wait: the run is simply done.
        break;
      }
      steps.push({
        node: node.id,
        kind: "wait",
        type: "wait",
        status: "waiting",
      });
      return { steps, wait: { nodeId: node.next, minutes: node.minutes } };
    }
  }
  return { steps, wait: null };
}
