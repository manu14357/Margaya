import { and, desc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { memberStatements, satisfies } from "../ai-agent/rights";
import { recordAudit } from "../audit-log/record";
import db from "../database";
import {
  automationRuleTable,
  automationRunTable,
  projectTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import type { ApiKey, z } from "../openapi";
import { canSeeProject } from "../project/visibility";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { resolveTimezone } from "../utils/zoned-date";
import { mayCreateTasksIn } from "./actions";
import { forgetAutomationRules } from "./engine";
import { ruleReferenceIssues } from "./references";
import { nextTimerRun } from "./schedule";
import type {
  createAutomationRuleBody,
  updateAutomationRuleBody,
} from "./schema";
import {
  type AutomationRuleDefinition,
  automationActionSchema,
  automationConditionGroupSchema,
  automationTriggerSchema,
} from "./vocabulary";

// Rule CRUD and the run history. The routes check workspace access,
// project visibility and project:read / project:update first.

export const RULES_PER_PROJECT = 100;
const RULE_NOT_FOUND = "Automation rule not found";

type Row = typeof automationRuleTable.$inferSelect;

function toRule(row: Row) {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    enabled: row.enabled,
    trigger: automationTriggerSchema.parse(row.trigger),
    conditions: row.conditions
      ? automationConditionGroupSchema.parse(row.conditions)
      : null,
    actions: automationActionSchema.array().parse(row.actions),
    createdBy: row.createdBy,
    runCount: row.runCount,
    failureCount: row.failureCount,
    lastRunAt: row.lastRunAt,
    lastOutcome: (row.lastOutcome ?? null) as
      | "success"
      | "partial"
      | "failed"
      | "skipped"
      | null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function projectInfo(projectId: string) {
  const [project] = await db
    .select({
      workspaceId: projectTable.workspaceId,
      name: projectTable.name,
      timezone: workspaceTable.timezone,
    })
    .from(projectTable)
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(eq(projectTable.id, projectId))
    .limit(1);
  if (!project) throw new HTTPException(404, { message: "Project not found" });
  return project;
}

/** When the timer job first looks at a rule; null for untimed or off rules. */
function firstTimerRun(
  rule: AutomationRuleDefinition,
  enabled: boolean,
  timezone: string | null,
): Date | null {
  if (!enabled) return null;
  return nextTimerRun(rule.trigger, resolveTimezone(timezone), new Date());
}

/** The API key a request uses, as far as a rule's save needs it. */
export type SaverKey = Pick<ApiKey, "permissions" | "projectIds"> | null;

async function loadRule(projectId: string, ruleId: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(automationRuleTable)
    .where(
      and(
        eq(automationRuleTable.id, ruleId),
        eq(automationRuleTable.projectId, projectId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: RULE_NOT_FOUND });
  return row;
}

/**
 * "Create task" acts for whoever saves the rule: they (and the API key they
 * use) must be able to create tasks in the target project. A project they
 * can't see answers like one that does not exist.
 */
async function assertMayCreateTasks(
  projectId: string,
  rule: AutomationRuleDefinition,
  saver: { workspaceId: string; userId: string; key?: SaverKey },
) {
  for (const [index, action] of rule.actions.entries()) {
    if (action.type !== "create_task") continue;
    const targetId = action.projectId ?? projectId;
    const notFound = new HTTPException(400, {
      message: `actions.${index}.projectId: project not found`,
    });
    if (saver.key?.projectIds && !saver.key.projectIds.includes(targetId)) {
      throw notFound;
    }
    if (!(await canSeeProject(saver.userId, targetId))) throw notFound;
    const keyAllows =
      !saver.key?.permissions ||
      (saver.key.permissions.task ?? []).includes("create");
    if (
      !keyAllows ||
      !(await mayCreateTasksIn(saver.workspaceId, saver.userId, targetId))
    ) {
      throw new HTTPException(403, {
        message:
          "Create task acts for you, so you need permission to create tasks in that project",
      });
    }
  }
}

async function assertValid(
  projectId: string,
  rule: AutomationRuleDefinition,
  saver?: { workspaceId: string; userId: string; key?: SaverKey },
) {
  const issues = await ruleReferenceIssues(projectId, rule);
  if (issues.length > 0) {
    throw new HTTPException(400, { message: issues.join("; ") });
  }
  if (saver) await assertMayCreateTasks(projectId, rule, saver);
  // A "Run agent" action acts for whoever saves the rule.
  if (saver && rule.actions.some((action) => action.type === "run_agent")) {
    const rights = await memberStatements(saver.workspaceId, saver.userId);
    if (!rights || !satisfies(rights, { ai: ["use"] })) {
      throw new HTTPException(403, {
        message: "Run agent acts for you, so you need ai:use",
      });
    }
  }
}

function audit(
  workspaceId: string,
  action:
    | "automation.rule_created"
    | "automation.rule_updated"
    | "automation.rule_deleted",
  row: Pick<Row, "id" | "name" | "projectId">,
  metadata: Record<string, unknown> = {},
) {
  return recordAudit({
    workspaceId,
    action,
    target: { type: "automation_rule", id: row.id, label: row.name },
    metadata: { projectId: row.projectId, ...metadata },
  });
}

export async function listAutomationRules(projectId: string) {
  const rows = await db
    .select()
    .from(automationRuleTable)
    .where(eq(automationRuleTable.projectId, projectId))
    .orderBy(automationRuleTable.createdAt, automationRuleTable.id);
  return { rules: rows.map(toRule) };
}

export async function createAutomationRule(input: {
  projectId: string;
  userId: string;
  body: z.infer<typeof createAutomationRuleBody>;
  key?: SaverKey;
}) {
  const { projectId, userId, body } = input;
  const project = await projectInfo(projectId);
  await assertValid(projectId, body, {
    workspaceId: project.workspaceId,
    userId,
    key: input.key ?? null,
  });
  const existing = await db
    .select({ id: automationRuleTable.id })
    .from(automationRuleTable)
    .where(eq(automationRuleTable.projectId, projectId))
    .limit(RULES_PER_PROJECT);
  if (existing.length >= RULES_PER_PROJECT) {
    throw new HTTPException(400, {
      message: `A project can have at most ${RULES_PER_PROJECT} automation rules`,
    });
  }
  const [row] = await db
    .insert(automationRuleTable)
    .values({
      projectId,
      name: body.name,
      enabled: body.enabled,
      triggerType: body.trigger.type,
      trigger: body.trigger,
      conditions: body.conditions ?? null,
      actions: body.actions,
      createdBy: userId,
      updatedBy: userId,
      nextRunAt: firstTimerRun(body, body.enabled, project.timezone),
    })
    .returning();
  if (!row) throw new HTTPException(500, { message: "Failed to save rule" });
  forgetAutomationRules(projectId);
  await audit(project.workspaceId, "automation.rule_created", row, {
    trigger: row.triggerType,
    enabled: row.enabled,
  });
  return toRule(row);
}

export async function updateAutomationRule(input: {
  projectId: string;
  ruleId: string;
  userId: string;
  patch: z.infer<typeof updateAutomationRuleBody>;
  key?: SaverKey;
}) {
  const { projectId, ruleId, userId, patch } = input;
  const project = await projectInfo(projectId);
  const stored = await loadRule(projectId, ruleId);
  const current = toRule(stored);
  const next: AutomationRuleDefinition = {
    name: patch.name ?? current.name,
    trigger: patch.trigger ?? current.trigger,
    conditions:
      patch.conditions !== undefined ? patch.conditions : current.conditions,
    actions: patch.actions ?? current.actions,
  };
  const definitionChanged =
    patch.trigger !== undefined ||
    patch.conditions !== undefined ||
    patch.actions !== undefined;
  // Turning a rule off always works, even when what it names is gone.
  // The rule's actions run as whoever last saved a checked change, so only
  // a checked save takes the rule over: renaming or turning it off leaves
  // it acting for the same person.
  const checked = definitionChanged || patch.enabled === true;
  if (checked) {
    await assertValid(projectId, next, {
      workspaceId: project.workspaceId,
      userId,
      key: input.key ?? null,
    });
  }
  const enabled = patch.enabled ?? current.enabled;
  const [row] = await db
    .update(automationRuleTable)
    .set({
      name: next.name,
      enabled,
      triggerType: next.trigger.type,
      trigger: next.trigger,
      conditions: next.conditions ?? null,
      actions: next.actions,
      updatedBy: checked ? userId : stored.updatedBy,
      // A save starts timed rules afresh (a new schedule's next slot).
      nextRunAt: firstTimerRun(next, enabled, project.timezone),
    })
    .where(eq(automationRuleTable.id, ruleId))
    .returning();
  if (!row) throw new HTTPException(404, { message: RULE_NOT_FOUND });
  forgetAutomationRules(projectId);
  await audit(project.workspaceId, "automation.rule_updated", row, {
    changed: Object.keys(patch),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
  });
  return toRule(row);
}

export async function deleteAutomationRule(input: {
  projectId: string;
  ruleId: string;
}) {
  const project = await projectInfo(input.projectId);
  const row = await loadRule(input.projectId, input.ruleId);
  await db
    .delete(automationRuleTable)
    .where(eq(automationRuleTable.id, row.id));
  forgetAutomationRules(input.projectId);
  await audit(project.workspaceId, "automation.rule_deleted", row);
  return { id: row.id, deleted: true as const };
}

export async function listAutomationRuns(input: {
  projectId: string;
  ruleId?: string;
  limit: number;
}) {
  const rows = await db
    .select({
      id: automationRunTable.id,
      ruleId: automationRunTable.ruleId,
      ruleName: automationRuleTable.name,
      taskId: automationRunTable.taskId,
      taskNumber: taskTable.number,
      taskTitle: taskTable.title,
      projectSlug: projectTable.slug,
      triggerType: automationRunTable.triggerType,
      outcome: automationRunTable.outcome,
      error: automationRunTable.error,
      actions: automationRunTable.actions,
      depth: automationRunTable.depth,
      createdAt: automationRunTable.createdAt,
    })
    .from(automationRunTable)
    .innerJoin(
      automationRuleTable,
      eq(automationRuleTable.id, automationRunTable.ruleId),
    )
    .innerJoin(projectTable, eq(projectTable.id, automationRunTable.projectId))
    .leftJoin(taskTable, eq(taskTable.id, automationRunTable.taskId))
    .where(
      and(
        eq(automationRunTable.projectId, input.projectId),
        input.ruleId ? eq(automationRunTable.ruleId, input.ruleId) : undefined,
      ),
    )
    .orderBy(desc(automationRunTable.createdAt), desc(automationRunTable.id))
    .limit(input.limit);
  return {
    runs: rows.map(({ taskNumber, projectSlug, actions, ...row }) => ({
      ...row,
      taskKey:
        row.taskId && row.taskTitle !== null
          ? formatTaskKey(projectSlug, taskNumber)
          : null,
      actions: (actions ?? []) as {
        type: string;
        status: "applied" | "unchanged" | "failed";
        error?: string;
      }[],
    })),
  };
}
