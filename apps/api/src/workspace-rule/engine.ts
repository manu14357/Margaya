import { and, count, eq, gte, lt, ne, sql } from "drizzle-orm";
import { memberStatements, satisfies } from "../ai-agent/rights";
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
  workspaceTable,
} from "../database/schema";
import { eventContext } from "../events";
import { isWorkspaceGuest } from "../project/visibility";
import { resolveTimezone } from "../utils/zoned-date";
import { isWorkspaceAppEnabled } from "../workspace-app/gate";
import { type ActionResult, runWorkspaceActions } from "./actions";
import { loadRecord, recordKind, type TriggerHit } from "./triggers";
import { canSeeRecord } from "./visibility";
import {
  type WorkspaceRuleDefinition,
  type WorkspaceTrigger,
  workspaceRuleDefinitionSchema,
} from "./vocabulary";

// The workspace rule engine (owner decision D9). Module subscribers hand it
// a record event; it finds the workspace's enabled rules for that trigger
// and runs their actions as "Automation", after the change was committed
// and outside its request, so a failing run never undoes a person's work.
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

export const MAX_DEPTH = 3;
export const RULE_RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const RULE_CACHE_MS = 5_000;
/** How long runs stay in the history. */
export const WORKSPACE_RULE_RUN_RETENTION_DAYS = 30;

export type WorkspaceEngineRule = {
  id: string;
  workspaceId: string;
  name: string;
  definition: WorkspaceRuleDefinition;
  ownerId: string | null;
};

type CacheEntry = { at: number; rules: WorkspaceEngineRule[] };
const ruleCache = new Map<string, CacheEntry>();

/** Forget cached rules (after a rule changes, and in tests). */
export function forgetWorkspaceRules(workspaceId?: string) {
  if (workspaceId) ruleCache.delete(workspaceId);
  else ruleCache.clear();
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
  const rules = rows.flatMap((row): WorkspaceEngineRule[] => {
    const parsed = workspaceRuleDefinitionSchema.safeParse({
      name: row.name,
      trigger: row.trigger,
      actions: row.actions,
    });
    return parsed.success
      ? [
          {
            id: row.id,
            workspaceId: row.workspaceId,
            name: row.name,
            definition: parsed.data,
            ownerId: row.updatedBy ?? row.createdBy,
          },
        ]
      : [];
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
  const job = new Promise<void>((resolve) => {
    setImmediate(() => {
      handleWorkspaceTrigger(hit, parent)
        .catch((error) => {
          console.error("Workspace automation run failed:", error);
        })
        .finally(resolve);
    });
  });
  pending.add(job);
  void job.finally(() => pending.delete(job));
}

type RunOutcome = "success" | "partial" | "failed" | "skipped";

function outcomeOf(results: readonly ActionResult[]): RunOutcome {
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

async function logRun(input: {
  rule: WorkspaceEngineRule;
  hit: TriggerHit;
  outcome: RunOutcome;
  error?: string | null;
  actions?: ActionResult[];
}) {
  await db.insert(workspaceAutomationRunTable).values({
    ruleId: input.rule.id,
    workspaceId: input.rule.workspaceId,
    triggerType: input.hit.type,
    recordType: input.hit.recordType,
    recordId: input.hit.recordId,
    outcome: input.outcome,
    error: input.error ?? null,
    actions: input.actions ?? null,
  });
  await db
    .update(workspaceAutomationRuleTable)
    .set({
      runCount: sql`${workspaceAutomationRuleTable.runCount} + 1`,
      failureCount:
        input.outcome === "failed" || input.outcome === "partial"
          ? sql`${workspaceAutomationRuleTable.failureCount} + 1`
          : workspaceAutomationRuleTable.failureCount,
      lastRunAt: new Date(),
      lastOutcome: input.outcome,
      // Counters are not an edit of the rule.
      updatedAt: sql`${workspaceAutomationRuleTable.updatedAt}`,
    })
    .where(eq(workspaceAutomationRuleTable.id, input.rule.id));
}

/** The rule's owner, while they may still manage the workspace's rules. */
async function activeOwner(rule: WorkspaceEngineRule): Promise<string | null> {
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

/** Matches a record event against the workspace's rules and runs them. */
export async function handleWorkspaceTrigger(
  hit: TriggerHit,
  parent: AutomationStore | null = null,
  now: Date = new Date(),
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
  const timezone = await workspaceTimezone(hit.workspaceId);
  for (const rule of rules) {
    if (depth >= MAX_DEPTH) {
      await logRun({ rule, hit, outcome: "skipped", error: "LOOP_DEPTH" });
      continue;
    }
    const ownerId = await activeOwner(rule);
    if (!ownerId) {
      await logRun({ rule, hit, outcome: "skipped", error: "NO_RULE_OWNER" });
      continue;
    }
    if (!(await canSeeRecord(ownerId, record))) {
      await logRun({ rule, hit, outcome: "skipped", error: "RECORD_HIDDEN" });
      continue;
    }
    if ((await recentRuns(rule.id)) >= RULE_RATE_LIMIT) {
      await logRun({ rule, hit, outcome: "skipped", error: "RATE_LIMITED" });
      continue;
    }
    const store: AutomationStore = {
      ruleId: rule.id,
      ruleName: rule.name,
      projectId: record.task?.projectId ?? record.projectIds[0] ?? "",
      depth,
      chain: [...chain, rule.id],
      causedByAgent: parent?.causedByAgent === true,
    };
    // Outside the triggering request (its actor, IP and API key are not
    // ours), with an initiator no browser has, so every viewer gets the
    // realtime updates, the triggering person included.
    await auditContext.exit(() =>
      eventContext.run({ initiatorId: "automation" }, () =>
        automationContext.run(store, async () => {
          try {
            const results = await runWorkspaceActions(
              rule.definition.actions,
              {
                record,
                ruleId: rule.id,
                ruleName: rule.name,
                ownerId,
                timezone,
              },
              now,
            );
            const outcome = outcomeOf(results);
            await logRun({
              rule,
              hit,
              outcome,
              error: results.find((result) => result.error)?.error ?? null,
              actions: results,
            });
            if (results.some((result) => result.status === "applied")) {
              await recordAudit({
                workspaceId: hit.workspaceId,
                action: "automation.rule_ran",
                target: {
                  type: hit.recordType,
                  id: hit.recordId,
                  label: record.number,
                },
                metadata: {
                  scope: "workspace",
                  ruleId: rule.id,
                  ruleName: rule.name,
                  outcome,
                  actions: results.map(
                    (result) => `${result.type}:${result.status}`,
                  ),
                },
              });
            }
          } catch (error) {
            console.error(
              `Workspace automation rule ${rule.id} failed:`,
              error,
            );
            await logRun({
              rule,
              hit,
              outcome: "failed",
              error: "INTERNAL_ERROR",
            }).catch(() => undefined);
          }
        }),
      ),
    );
  }
}

/** Deletes runs older than the retention; returns how many. */
export async function sweepWorkspaceRuleRuns(
  now: Date = new Date(),
): Promise<number> {
  const before = new Date(
    now.getTime() - WORKSPACE_RULE_RUN_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );
  const removed = await db
    .delete(workspaceAutomationRunTable)
    .where(lt(workspaceAutomationRunTable.createdAt, before))
    .returning({ id: workspaceAutomationRunTable.id });
  return removed.length;
}
