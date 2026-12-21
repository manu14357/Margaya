import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  lt,
  lte,
  ne,
  sql,
} from "drizzle-orm";
import { memberStatements, satisfies, userKind } from "../ai-agent/rights";
import { auditContext } from "../audit-log/context";
import { recordAudit } from "../audit-log/record";
import {
  type AutomationStore,
  automationContext,
  currentAutomation,
} from "../automation-rule/context";
import db from "../database";
import {
  workspaceAutomationRuleTable,
  workspaceAutomationRunTable,
  workspaceAutomationWaitTable,
  workspaceTable,
} from "../database/schema";
import { eventContext, publishEvent } from "../events";
import createNotification from "../notification/controllers/create-notification";
import { isWorkspaceGuest } from "../project/visibility";
import { resolveTimezone } from "../utils/zoned-date";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { type ActionResult, errorCode, runWorkspaceActions } from "./actions";
import { checkFlowCondition } from "./conditions";
import {
  linearFlow,
  type StepResult,
  type WorkspaceFlow,
  walkFlow,
  workspaceFlowSchema,
} from "./flow";
import {
  type LoadedRecord,
  loadRecord,
  type RecordType,
  recordKind,
  type TriggerHit,
} from "./triggers";
import { canSeeRecord } from "./visibility";
import {
  type WorkspaceRuleDefinition,
  type WorkspaceTrigger,
  type WorkspaceTriggerType,
  workspaceRuleDefinitionSchema,
} from "./vocabulary";

// The workspace rule engine (owner decision D9, canvas and runtime in wave
// 8). Module subscribers hand it a record event; it finds the workspace's
// enabled rules for that trigger and walks each rule's steps as
// "Automation", after the change was committed and outside its request, so
// a failing run never undoes a person's work. A rule without a canvas walks
// its actions one after another (flow.ts linearFlow): one code path.
//
// Project rules come first and are untouched: they run from their own
// subscribers. Workspace rules are additive and react only to module
// records.
//
// Guards, each logged as a skipped run with a code:
// - NO_RULE_OWNER: whoever last saved the rule left, or lost
//   workspace:manage_settings. A rule never acts for nobody.
// - RECORD_HIDDEN: the owner may not see the record (restricted project,
//   missing read permission, the type's own rule). A rule never acts on, or
//   tells anyone about, a record its owner could not open.
// - LOOP_DEPTH / a rule in its own chain: actions run inside the same
//   AsyncLocalStorage store project rules use, so chains across both kinds
//   of rules are counted together and a rule never re-triggers itself.
// - RATE_LIMITED: a rule runs at most RULE_RATE_LIMIT times a minute,
//   counted in the run log (so across instances).
//
// Runtime: every step's result is kept on the run. A wait step
// parks the run in workspace_automation_wait; resumeWorkspaceWaits (every
// minute, any instance, row locks) walks on and checks the owner and the
// record again. RULE_FAILURE_LIMIT failed runs in a row turn the rule off
// and tell its owner; an admin can retry a failed run.

export const MAX_DEPTH = 3;
export const RULE_RATE_LIMIT = 30;
/** Failed or partly failed runs in a row before a rule turns itself off. */
export const RULE_FAILURE_LIMIT = 5;
const RATE_WINDOW_MS = 60_000;
const RULE_CACHE_MS = 5_000;
/** How long runs stay in the history. */
export const WORKSPACE_RULE_RUN_RETENTION_DAYS = 30;
/** Waits resumed per sweep, per instance. */
const WAIT_BATCH = 50;

export type WorkspaceEngineRule = {
  id: string;
  workspaceId: string;
  name: string;
  definition: WorkspaceRuleDefinition;
  /** The canvas; null for a list rule (its actions in order). */
  flow: WorkspaceFlow | null;
  ownerId: string | null;
};

export type RunOutcome =
  | "success"
  | "partial"
  | "failed"
  | "skipped"
  | "waiting";

type Row = typeof workspaceAutomationRuleTable.$inferSelect;

type CacheEntry = { at: number; rules: WorkspaceEngineRule[] };
const ruleCache = new Map<string, CacheEntry>();

/** Forget cached rules (after a rule changes, and in tests). */
export function forgetWorkspaceRules(workspaceId?: string) {
  if (workspaceId) ruleCache.delete(workspaceId);
  else ruleCache.clear();
}

/** A stored rule, parsed; null when it no longer fits the vocabulary. */
export function engineRule(row: Row): WorkspaceEngineRule | null {
  const parsed = workspaceRuleDefinitionSchema.safeParse({
    name: row.name,
    trigger: row.trigger,
    actions: row.actions,
  });
  if (!parsed.success) return null;
  let flow: WorkspaceFlow | null = null;
  if (row.flow) {
    const parsedFlow = workspaceFlowSchema.safeParse(row.flow);
    if (!parsedFlow.success) return null;
    flow = parsedFlow.data;
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    definition: parsed.data,
    flow,
    ownerId: row.updatedBy ?? row.createdBy,
  };
}

/** The workspace's enabled rules, parsed; invalid stored rules are skipped. */
export async function enabledWorkspaceRules(
  workspaceId: string,
): Promise<WorkspaceEngineRule[]> {
  const hit = ruleCache.get(workspaceId);
  if (hit && Date.now() - hit.at < RULE_CACHE_MS) return hit.rules;
  const rows = await db
    .select()
    .from(workspaceAutomationRuleTable)
    .where(
      and(
        eq(workspaceAutomationRuleTable.workspaceId, workspaceId),
        eq(workspaceAutomationRuleTable.enabled, true),
      ),
    );
  const rules = rows.flatMap((row) => {
    const rule = engineRule(row);
    return rule ? [rule] : [];
  });
  ruleCache.set(workspaceId, { at: Date.now(), rules });
  return rules;
}

/** Whether a rule's trigger filters let this record through. */
export function triggerFits(
  trigger: WorkspaceTrigger,
  hit: TriggerHit,
): boolean {
  if (trigger.type !== hit.type) return false;
  if ("projectIds" in trigger && trigger.projectIds?.length) {
    if (!hit.projectId || !trigger.projectIds.includes(hit.projectId)) {
      return false;
    }
  }
  if (trigger.type === "inspection_failed" && trigger.criticalOnly) {
    return hit.criticalFailed === true;
  }
  return true;
}

const pending = new Set<Promise<void>>();

/** Waits for queued runs (tests and shutdown). */
export async function settleWorkspaceRuleRuns(): Promise<void> {
  while (pending.size > 0) await Promise.allSettled([...pending]);
}

/**
 * Queues a record event. The work starts on the next turn of the event
 * loop, after the publisher's own code, and its errors are logged.
 */
export function enqueueWorkspaceTrigger(hit: TriggerHit) {
  const parent = currentAutomation();
  const initiatorId = eventContext.getStore()?.initiatorId ?? null;
  const job = new Promise<void>((resolve) => {
    setImmediate(() => {
      handleWorkspaceTrigger(hit, parent, new Date(), initiatorId)
        .catch((error) => {
          console.error("Workspace automation run failed:", error);
        })
        .finally(resolve);
    });
  });
  pending.add(job);
  void job.finally(() => pending.delete(job));
}

/** The final outcome of a run from its action steps. */
export function outcomeOf(
  results: readonly Pick<ActionResult, "status">[],
): Exclude<RunOutcome, "skipped" | "waiting"> {
  const failed = results.filter((result) => result.status === "failed").length;
  if (failed === 0) return "success";
  return failed === results.length ? "failed" : "partial";
}

async function recentRuns(ruleId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(workspaceAutomationRunTable)
    .where(
      and(
        eq(workspaceAutomationRunTable.ruleId, ruleId),
        ne(workspaceAutomationRunTable.outcome, "skipped"),
        gte(
          workspaceAutomationRunTable.createdAt,
          new Date(Date.now() - RATE_WINDOW_MS),
        ),
      ),
    );
  return row?.value ?? 0;
}

/**
 * The trigger's ids and flags a run keeps, so a retry can rebuild it, and
 * whether an agent started the chain.
 */
function contextOf(
  hit: TriggerHit,
  causedByAgent: boolean,
): Record<string, unknown> {
  return {
    projectId: hit.projectId,
    taskId: hit.taskId,
    ...(causedByAgent ? { causedByAgent: true } : {}),
    ...(hit.criticalFailed !== undefined
      ? { criticalFailed: hit.criticalFailed }
      : {}),
    ...(hit.checklistName ? { checklistName: hit.checklistName } : {}),
  };
}

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/** The trigger a stored run stands for. */
function hitOfRun(run: {
  workspaceId: string;
  triggerType: string;
  recordType: string;
  recordId: string;
  context: Record<string, unknown> | null;
}): TriggerHit {
  const context = run.context ?? {};
  return {
    type: run.triggerType as WorkspaceTriggerType,
    workspaceId: run.workspaceId,
    recordType: run.recordType as RecordType,
    recordId: run.recordId,
    projectId: str(context.projectId),
    taskId: str(context.taskId),
    ...(typeof context.criticalFailed === "boolean"
      ? { criticalFailed: context.criticalFailed }
      : {}),
    ...(str(context.checklistName)
      ? { checklistName: str(context.checklistName) }
      : {}),
  };
}

function actionResults(steps: readonly StepResult[]): ActionResult[] {
  return steps
    .filter((step) => step.kind === "action")
    .map((step) => ({
      type: step.type as ActionResult["type"],
      status: step.status as ActionResult["status"],
      ...(step.error ? { error: step.error } : {}),
    }));
}

function announceRun(workspaceId: string, ruleId: string, runId: string) {
  // Ids and the outcome code only; never the record's fields.
  void publishEvent("workspace_automation.run_logged", {
    workspaceId,
    ruleId,
    runId,
  }).catch(() => undefined);
}

/**
 * Counts a finished run against the rule: counters, the failure streak, and
 * at RULE_FAILURE_LIMIT the rule turns off and its owner hears of it.
 */
async function countRun(
  rule: Pick<WorkspaceEngineRule, "id" | "workspaceId" | "name" | "ownerId">,
  outcome: RunOutcome,
) {
  if (outcome === "waiting") return;
  const failing = outcome === "failed" || outcome === "partial";
  const [row] = await db
    .update(workspaceAutomationRuleTable)
    .set({
      runCount: sql`${workspaceAutomationRuleTable.runCount} + 1`,
      failureCount: failing
        ? sql`${workspaceAutomationRuleTable.failureCount} + 1`
        : workspaceAutomationRuleTable.failureCount,
      failureStreak: failing
        ? sql`${workspaceAutomationRuleTable.failureStreak} + 1`
        : outcome === "success"
          ? 0
          : workspaceAutomationRuleTable.failureStreak,
      lastRunAt: new Date(),
      lastOutcome: outcome,
      // Counters are not an edit of the rule.
      updatedAt: sql`${workspaceAutomationRuleTable.updatedAt}`,
    })
    .where(eq(workspaceAutomationRuleTable.id, rule.id))
    .returning({
      failureStreak: workspaceAutomationRuleTable.failureStreak,
      enabled: workspaceAutomationRuleTable.enabled,
    });
  if (!row?.enabled || row.failureStreak < RULE_FAILURE_LIMIT) return;
  await turnOffFailingRule(rule);
}

async function turnOffFailingRule(
  rule: Pick<WorkspaceEngineRule, "id" | "workspaceId" | "name" | "ownerId">,
) {
  // Compare-and-set: of two runs failing at once, one turns it off.
  const [row] = await db
    .update(workspaceAutomationRuleTable)
    .set({
      enabled: false,
      turnedOffReason: "failing",
      updatedAt: sql`${workspaceAutomationRuleTable.updatedAt}`,
    })
    .where(
      and(
        eq(workspaceAutomationRuleTable.id, rule.id),
        eq(workspaceAutomationRuleTable.enabled, true),
      ),
    )
    .returning({ id: workspaceAutomationRuleTable.id });
  if (!row) return;
  forgetWorkspaceRules(rule.workspaceId);
  await recordAudit({
    workspaceId: rule.workspaceId,
    action: "automation.rule_turned_off",
    target: {
      type: "workspace_automation_rule",
      id: rule.id,
      label: rule.name,
    },
    metadata: {
      scope: "workspace",
      reason: "failing",
      failures: RULE_FAILURE_LIMIT,
    },
  }).catch(() => undefined);
  void publishEvent("workspace_automation.rule_turned_off", {
    workspaceId: rule.workspaceId,
    ruleId: rule.id,
    reason: "failing",
  }).catch(() => undefined);
  if (rule.ownerId) {
    await createNotification({
      userId: rule.ownerId,
      type: "automation_notice",
      title: `Automation turned off: ${rule.name}`,
      content: `It failed ${RULE_FAILURE_LIMIT} times in a row. Open Settings → Automation to see its runs, fix it and turn it on again.`,
      eventData: {
        workspaceId: rule.workspaceId,
        ruleName: rule.name,
        message: `Failed ${RULE_FAILURE_LIMIT} times in a row`,
      },
      resourceId: rule.workspaceId,
      resourceType: "workspace",
      actorId: null,
    }).catch(() => undefined);
  }
}

async function logRun(input: {
  rule: WorkspaceEngineRule;
  hit: TriggerHit;
  causedByAgent: boolean;
  outcome: RunOutcome;
  error?: string | null;
  steps?: StepResult[];
  retryOf?: string | null;
}): Promise<string> {
  const steps = input.steps ?? [];
  const [row] = await db
    .insert(workspaceAutomationRunTable)
    .values({
      ruleId: input.rule.id,
      workspaceId: input.rule.workspaceId,
      triggerType: input.hit.type,
      recordType: input.hit.recordType,
      recordId: input.hit.recordId,
      outcome: input.outcome,
      error: input.error ?? null,
      actions: input.steps ? actionResults(steps) : null,
      steps: input.steps ?? null,
      context: contextOf(input.hit, input.causedByAgent),
      retryOf: input.retryOf ?? null,
    })
    .returning({ id: workspaceAutomationRunTable.id });
  const runId = row?.id ?? "";
  await countRun(input.rule, input.outcome);
  announceRun(input.rule.workspaceId, input.rule.id, runId);
  return runId;
}

/** The rule's owner, while they may still manage the workspace's rules. */
async function activeOwner(
  rule: Pick<WorkspaceEngineRule, "workspaceId" | "ownerId">,
): Promise<string | null> {
  if (!rule.ownerId) return null;
  const rights = await memberStatements(rule.workspaceId, rule.ownerId);
  if (!rights || !satisfies(rights, { workspace: ["manage_settings"] })) {
    return null;
  }
  if (await isWorkspaceGuest(rule.ownerId, rule.workspaceId)) return null;
  return rule.ownerId;
}

async function workspaceTimezone(workspaceId: string): Promise<string> {
  const [row] = await db
    .select({ timezone: workspaceTable.timezone })
    .from(workspaceTable)
    .where(eq(workspaceTable.id, workspaceId))
    .limit(1);
  return resolveTimezone(row?.timezone ?? null);
}

type WalkInput = {
  rule: WorkspaceEngineRule;
  record: LoadedRecord;
  ownerId: string;
  timezone: string;
  from: string | null;
  now: Date;
};

/** Walks the rule's steps from one step, as the rule owner. */
async function walkRule(input: WalkInput) {
  const { rule, record, ownerId, timezone, now } = input;
  const flow = rule.flow ?? linearFlow(rule.definition.actions);
  return walkFlow(flow, input.from, {
    runAction: async (action) => {
      const [result] = await runWorkspaceActions(
        [action],
        { record, ruleId: rule.id, ruleName: rule.name, ownerId, timezone },
        now,
      );
      return result ?? { status: "failed", error: "INTERNAL_ERROR" };
    },
    checkCondition: (condition) =>
      checkFlowCondition(condition, record, timezone, now),
  });
}

/** Runs fn as Automation, outside the triggering request. */
function asAutomation<T>(store: AutomationStore, fn: () => Promise<T>) {
  // Outside the triggering request (its actor, IP and API key are not
  // ours), with an initiator no browser has, so every viewer gets the
  // realtime updates, the triggering person included.
  return auditContext.exit(() =>
    eventContext.run({ initiatorId: "automation" }, () =>
      automationContext.run(store, fn),
    ),
  );
}

async function auditRun(
  hit: TriggerHit,
  record: LoadedRecord,
  rule: WorkspaceEngineRule,
  outcome: RunOutcome,
  steps: readonly StepResult[],
) {
  const results = actionResults(steps);
  if (!results.some((result) => result.status === "applied")) return;
  await recordAudit({
    workspaceId: hit.workspaceId,
    action: "automation.rule_ran",
    target: { type: hit.recordType, id: hit.recordId, label: record.number },
    metadata: {
      scope: "workspace",
      ruleId: rule.id,
      ruleName: rule.name,
      outcome,
      actions: results.map((result) => `${result.type}:${result.status}`),
    },
  });
}

async function parkRun(input: {
  rule: WorkspaceEngineRule;
  runId: string;
  nodeId: string;
  minutes: number;
  depth: number;
  causedByAgent: boolean;
  now: Date;
}) {
  await db.insert(workspaceAutomationWaitTable).values({
    workspaceId: input.rule.workspaceId,
    ruleId: input.rule.id,
    runId: input.runId,
    nodeId: input.nodeId,
    depth: input.depth,
    causedByAgent: input.causedByAgent,
    resumeAt: new Date(input.now.getTime() + input.minutes * 60_000),
  });
}

/**
 * Runs one rule for one record after the guards: walks its steps, logs the
 * run and parks it at a wait. Returns the run id.
 */
async function executeRule(input: {
  rule: WorkspaceEngineRule;
  hit: TriggerHit;
  record: LoadedRecord | null;
  parent: AutomationStore | null;
  depth: number;
  /** An agent's change started the chain: no rule after it runs an agent. */
  causedByAgent: boolean;
  now: Date;
  retryOf?: string | null;
}): Promise<string> {
  const { rule, hit, depth, causedByAgent, now } = input;
  const chain = input.parent?.chain ?? [];
  const skip = (error: string) =>
    logRun({
      rule,
      hit,
      causedByAgent,
      outcome: "skipped",
      error,
      retryOf: input.retryOf,
    });
  if (depth >= MAX_DEPTH) return skip("LOOP_DEPTH");
  const ownerId = await activeOwner(rule);
  if (!ownerId) return skip("NO_RULE_OWNER");
  const record = input.record;
  if (!record) return skip("RECORD_GONE");
  if (!(await canSeeRecord(ownerId, record))) return skip("RECORD_HIDDEN");
  if ((await recentRuns(rule.id)) >= RULE_RATE_LIMIT) {
    return skip("RATE_LIMITED");
  }
  const timezone = await workspaceTimezone(hit.workspaceId);
  const store: AutomationStore = {
    ruleId: rule.id,
    ruleName: rule.name,
    projectId: record.task?.projectId ?? record.projectIds[0] ?? "",
    depth,
    chain: [...chain, rule.id],
    causedByAgent,
  };
  return asAutomation(store, async () => {
    try {
      const flow = rule.flow ?? linearFlow(rule.definition.actions);
      const walked = await walkRule({
        rule,
        record,
        ownerId,
        timezone,
        from: flow.start,
        now,
      });
      const results = actionResults(walked.steps);
      const outcome: RunOutcome = walked.wait ? "waiting" : outcomeOf(results);
      const runId = await logRun({
        rule,
        hit,
        causedByAgent,
        outcome,
        error: results.find((result) => result.error)?.error ?? null,
        steps: walked.steps,
        retryOf: input.retryOf,
      });
      if (walked.wait) {
        await parkRun({
          rule,
          runId,
          nodeId: walked.wait.nodeId,
          minutes: walked.wait.minutes,
          depth,
          causedByAgent,
          now,
        });
      }
      await auditRun(hit, record, rule, outcome, walked.steps);
      return runId;
    } catch (error) {
      console.error(`Workspace automation rule ${rule.id} failed:`, error);
      return logRun({
        rule,
        hit,
        causedByAgent,
        outcome: "failed",
        error: errorCode(error),
        retryOf: input.retryOf,
      }).catch(() => "");
    }
  });
}

/** Whether the change came from an agent ("<user id>:<window id>"). */
async function startedByAgent(initiatorId: string | null): Promise<boolean> {
  const userId = initiatorId?.split(":")[0];
  if (!userId || userId === "automation") return false;
  return (await userKind(userId)) === "agent";
}

/** Matches a record event against the workspace's rules and runs them. */
export async function handleWorkspaceTrigger(
  hit: TriggerHit,
  parent: AutomationStore | null = null,
  now: Date = new Date(),
  initiatorId: string | null = null,
): Promise<void> {
  const chain = parent?.chain ?? [];
  const rules = (await enabledWorkspaceRules(hit.workspaceId)).filter(
    (rule) =>
      // Actions caused by a rule never trigger that rule again.
      !chain.includes(rule.id) && triggerFits(rule.definition.trigger, hit),
  );
  if (rules.length === 0) return;

  // A module that is off fires nothing, even from events already queued.
  const { appKey } = recordKind(hit.recordType);
  if (appKey && !(await isWorkspaceAppEnabled(hit.workspaceId, appKey))) {
    return;
  }
  const record = await loadRecord(hit);
  if (!record) return;

  const depth = parent ? parent.depth + 1 : 0;
  const causedByAgent =
    parent?.causedByAgent === true || (await startedByAgent(initiatorId));
  for (const rule of rules) {
    await executeRule({
      rule,
      hit,
      record,
      parent,
      depth,
      causedByAgent,
      now,
    });
  }
}

export class RetryRefusedError extends Error {}

/**
 * Runs a rule again for the record of one of its failed runs, with the
 * rule as it is now (also while it is off: fixing and retrying comes
 * before turning it back on). Every guard applies again. Returns the new
 * run's id.
 */
export async function retryWorkspaceRun(input: {
  workspaceId: string;
  runId: string;
  now?: Date;
}): Promise<string> {
  const [run] = await db
    .select()
    .from(workspaceAutomationRunTable)
    .where(
      and(
        eq(workspaceAutomationRunTable.id, input.runId),
        eq(workspaceAutomationRunTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!run) throw new RetryRefusedError("RUN_NOT_FOUND");
  if (run.outcome !== "failed" && run.outcome !== "partial") {
    throw new RetryRefusedError("NOT_FAILED");
  }
  const [row] = await db
    .select()
    .from(workspaceAutomationRuleTable)
    .where(eq(workspaceAutomationRuleTable.id, run.ruleId))
    .limit(1);
  const rule = row ? engineRule(row) : null;
  if (!rule) throw new RetryRefusedError("RULE_UNREADABLE");
  const hit = hitOfRun(run);
  const { appKey } = recordKind(hit.recordType);
  if (appKey && !(await isWorkspaceAppEnabled(hit.workspaceId, appKey))) {
    throw new RetryRefusedError("APP_OFF");
  }
  const record = await loadRecord(hit);
  return executeRule({
    rule,
    hit,
    record,
    parent: null,
    depth: 0,
    causedByAgent: run.context?.causedByAgent === true,
    now: input.now ?? new Date(),
    retryOf: run.id,
  });
}

/** Finishes a parked run without walking on. */
async function closeParked(
  runId: string,
  rule: Pick<WorkspaceEngineRule, "id" | "workspaceId" | "name" | "ownerId">,
  error: string,
) {
  await db
    .update(workspaceAutomationRunTable)
    .set({ outcome: "skipped", error })
    .where(eq(workspaceAutomationRunTable.id, runId));
  await countRun(rule, "skipped");
  announceRun(rule.workspaceId, rule.id, runId);
}

/** Walks on from one claimed wait. */
async function resumeOne(
  wait: typeof workspaceAutomationWaitTable.$inferSelect,
  now: Date,
) {
  const [run] = await db
    .select()
    .from(workspaceAutomationRunTable)
    .where(eq(workspaceAutomationRunTable.id, wait.runId))
    .limit(1);
  const [row] = await db
    .select()
    .from(workspaceAutomationRuleTable)
    .where(eq(workspaceAutomationRuleTable.id, wait.ruleId))
    .limit(1);
  if (!run || !row) return;
  const rule = engineRule(row);
  const ref = {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    ownerId: row.updatedBy ?? row.createdBy,
  };
  if (!row.enabled) return closeParked(run.id, ref, "RULE_OFF");
  if (!rule) return closeParked(run.id, ref, "RULE_UNREADABLE");
  const flow = rule.flow ?? linearFlow(rule.definition.actions);
  // The step to go on with must still be there and still follow a wait: an id
  // can be given to another step once its own is deleted.
  if (
    !flow.nodes.some((node) => node.id === wait.nodeId) ||
    !flow.nodes.some(
      (node) => node.kind === "wait" && node.next === wait.nodeId,
    )
  ) {
    return closeParked(run.id, ref, "FLOW_CHANGED");
  }
  const hit = hitOfRun(run);
  const { appKey } = recordKind(hit.recordType);
  if (appKey && !(await isWorkspaceAppEnabled(hit.workspaceId, appKey))) {
    return closeParked(run.id, ref, "APP_OFF");
  }
  const ownerId = await activeOwner(rule);
  if (!ownerId) return closeParked(run.id, ref, "NO_RULE_OWNER");
  const record = await loadRecord(hit);
  if (!record) return closeParked(run.id, ref, "RECORD_GONE");
  if (!(await canSeeRecord(ownerId, record))) {
    return closeParked(run.id, ref, "RECORD_HIDDEN");
  }
  const timezone = await workspaceTimezone(hit.workspaceId);
  const store: AutomationStore = {
    ruleId: rule.id,
    ruleName: rule.name,
    projectId: record.task?.projectId ?? record.projectIds[0] ?? "",
    depth: wait.depth,
    chain: [rule.id],
    causedByAgent: wait.causedByAgent,
  };
  await asAutomation(store, async () => {
    const walked = await walkRule({
      rule,
      record,
      ownerId,
      timezone,
      from: wait.nodeId,
      now,
    });
    const steps = [...((run.steps ?? []) as StepResult[]), ...walked.steps];
    const results = actionResults(steps);
    const outcome: RunOutcome = walked.wait ? "waiting" : outcomeOf(results);
    await db
      .update(workspaceAutomationRunTable)
      .set({
        outcome,
        error: results.find((result) => result.error)?.error ?? null,
        steps,
        actions: results,
      })
      .where(eq(workspaceAutomationRunTable.id, run.id));
    await countRun(rule, outcome);
    if (walked.wait) {
      await parkRun({
        rule,
        runId: run.id,
        nodeId: walked.wait.nodeId,
        minutes: walked.wait.minutes,
        depth: wait.depth,
        causedByAgent: wait.causedByAgent,
        now,
      });
    }
    announceRun(rule.workspaceId, rule.id, run.id);
    await auditRun(hit, record, rule, outcome, walked.steps);
  });
}

/**
 * Walks on with paused runs whose wait is over. Safe on every instance:
 * each wait is claimed and deleted under a row lock before it runs, so it
 * runs once. Returns how many it resumed.
 */
export async function resumeWorkspaceWaits(
  now: Date = new Date(),
): Promise<number> {
  const claimed = await db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(workspaceAutomationWaitTable)
      .where(lte(workspaceAutomationWaitTable.resumeAt, now))
      .orderBy(asc(workspaceAutomationWaitTable.resumeAt))
      .limit(WAIT_BATCH)
      .for("update", { skipLocked: true });
    if (due.length === 0) return [];
    await tx.delete(workspaceAutomationWaitTable).where(
      inArray(
        workspaceAutomationWaitTable.id,
        due.map((wait) => wait.id),
      ),
    );
    return due;
  });
  for (const wait of claimed) {
    try {
      await resumeOne(wait, now);
    } catch (error) {
      console.error(`Workspace automation wait ${wait.id} failed:`, error);
      await db
        .update(workspaceAutomationRunTable)
        .set({ outcome: "failed", error: "INTERNAL_ERROR" })
        .where(eq(workspaceAutomationRunTable.id, wait.runId))
        .catch(() => undefined);
    }
  }
  return claimed.length;
}

/** Deletes runs older than the retention; returns how many. */
export async function sweepWorkspaceRuleRuns(
  now: Date = new Date(),
): Promise<number> {
  const before = new Date(
    now.getTime() - WORKSPACE_RULE_RUN_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  // A run still waiting stays until it ends (its wait holds it).
  const removed = await db
    .delete(workspaceAutomationRunTable)
    .where(
      and(
        lt(workspaceAutomationRunTable.createdAt, before),
        ne(workspaceAutomationRunTable.outcome, "waiting"),
      ),
    )
    .returning({ id: workspaceAutomationRunTable.id });
  return removed.length;
}
