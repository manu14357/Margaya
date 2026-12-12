import { builtInRoles } from "@margaya/permissions";
import { and, desc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { memberStatements, satisfies } from "../ai-agent/rights";
import { recordViewer } from "../app-record/access";
import {
  getAppRecordType,
  isTypeInApps,
  visibleSummaries,
} from "../app-record/registry";
import { recordAudit } from "../audit-log/record";
import { mayCreateTasksIn } from "../automation-rule/actions";
import db from "../database";
import {
  projectTable,
  workspaceAutomationRuleTable,
  workspaceAutomationRunTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../database/schema";
import type { ApiKey, z } from "../openapi";
import { canSeeProject } from "../project/visibility";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { forgetWorkspaceRules } from "./engine";
import type {
  createWorkspaceRuleBody,
  updateWorkspaceRuleBody,
} from "./schema";
import {
  unknownWorkspaceVariables,
  type WorkspaceRuleDefinition,
  workspaceActionSchema,
  workspaceTriggerSchema,
} from "./vocabulary";

// Workspace rule CRUD and the run history. The routes check workspace
// access and workspace:manage_settings first.

export const RULES_PER_WORKSPACE = 100;
const RULE_NOT_FOUND = "Automation rule not found";

type Row = typeof workspaceAutomationRuleTable.$inferSelect;

/** The API key a request uses, as far as a rule's save needs it. */
export type SaverKey = Pick<ApiKey, "permissions" | "projectIds"> | null;

type Saver = { userId: string; key: SaverKey };

/**
 * The stored trigger and actions, or null when they no longer fit the
 * vocabulary (a rule restored from an older backup, say). The engine skips
 * such a rule too.
 */
function storedDefinition(row: Row) {
  const trigger = workspaceTriggerSchema.safeParse(row.trigger);
  const actions = workspaceActionSchema.array().safeParse(row.actions);
  if (!trigger.success || !actions.success) return null;
  return { trigger: trigger.data, actions: actions.data };
}

function toRule(row: Row) {
  const definition = storedDefinition(row);
  if (!definition) return null;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    enabled: row.enabled,
    trigger: definition.trigger,
    actions: definition.actions,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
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

/** A rule just saved, so it always fits the vocabulary. */
function savedRule(row: Row) {
  const rule = toRule(row);
  if (!rule) throw new HTTPException(500, { message: "Failed to save rule" });
  return rule;
}

async function loadRule(workspaceId: string, ruleId: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(workspaceAutomationRuleTable)
    .where(
      and(
        eq(workspaceAutomationRuleTable.id, ruleId),
        eq(workspaceAutomationRuleTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: RULE_NOT_FOUND });
  return row;
}

/** A live project of the workspace the saver (and their key) can see. */
async function projectVisible(
  workspaceId: string,
  projectId: string,
  saver: Saver,
): Promise<boolean> {
  if (saver.key?.projectIds && !saver.key.projectIds.includes(projectId)) {
    return false;
  }
  const [row] = await db
    .select({
      workspaceId: projectTable.workspaceId,
      archivedAt: projectTable.archivedAt,
      deletedAt: projectTable.deletedAt,
    })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  if (
    !row ||
    row.workspaceId !== workspaceId ||
    row.archivedAt ||
    row.deletedAt
  ) {
    return false;
  }
  return canSeeProject(saver.userId, projectId);
}

/** Problems with what a rule names; empty when it is fine to save. */
async function referenceIssues(
  workspaceId: string,
  rule: WorkspaceRuleDefinition,
  saver: Saver,
): Promise<string[]> {
  const issues: string[] = [];
  const trigger = rule.trigger;
  if ("projectIds" in trigger) {
    for (const [index, projectId] of (trigger.projectIds ?? []).entries()) {
      if (!(await projectVisible(workspaceId, projectId, saver))) {
        issues.push(`trigger.projectIds.${index}: project not found`);
      }
    }
  }

  const userIds = new Map<string, string>();
  const roles = new Map<string, string>();
  for (const [index, action] of rule.actions.entries()) {
    const at = `actions.${index}`;
    const texts: [string, string | undefined][] = [];
    if (action.type === "create_task") {
      texts.push([`${at}.title`, action.title]);
      texts.push([`${at}.description`, action.description]);
      if (!(await projectVisible(workspaceId, action.projectId, saver))) {
        issues.push(`${at}.projectId: project not found`);
      }
    }
    if (action.type === "notify") {
      texts.push([`${at}.message`, action.message]);
      for (const [userIndex, userId] of (action.userIds ?? []).entries()) {
        if (!userIds.has(userId))
          userIds.set(userId, `${at}.userIds.${userIndex}`);
      }
      for (const [roleIndex, role] of (action.workspaceRoles ?? []).entries()) {
        if (!roles.has(role))
          roles.set(role, `${at}.workspaceRoles.${roleIndex}`);
      }
    }
    for (const [path, text] of texts) {
      const unknown = text ? unknownWorkspaceVariables(text) : [];
      if (unknown.length > 0) {
        issues.push(
          `${path}: unknown variable ${unknown.map((name) => `{{${name}}}`).join(", ")}`,
        );
      }
    }
  }

  if (userIds.size > 0) {
    const members = new Set(
      (
        await db
          .select({ userId: workspaceUserTable.userId })
          .from(workspaceUserTable)
          .where(
            and(
              eq(workspaceUserTable.workspaceId, workspaceId),
              inArray(workspaceUserTable.userId, [...userIds.keys()]),
            ),
          )
      ).map((row) => row.userId),
    );
    for (const [userId, path] of userIds) {
      if (!members.has(userId))
        issues.push(`${path}: not a member of this workspace`);
    }
  }
  if (roles.size > 0) {
    const custom = new Set(
      (
        await db
          .select({ role: workspaceRoleTable.role })
          .from(workspaceRoleTable)
          .where(eq(workspaceRoleTable.workspaceId, workspaceId))
      ).map((row) => row.role),
    );
    for (const [role, path] of roles) {
      if (!Object.hasOwn(builtInRoles, role) && !custom.has(role)) {
        issues.push(`${path}: not a role of this workspace`);
      }
    }
  }
  return issues;
}

/**
 * A rule acts for whoever saves it: "create task" needs task:create in the
 * target project for them and their API key, and the set-task actions need
 * task:update (checked again per project when the rule runs).
 */
async function assertMayCreateTasks(
  workspaceId: string,
  rule: WorkspaceRuleDefinition,
  saver: Saver,
) {
  if (rule.actions.some((action) => action.type.startsWith("set_task_"))) {
    const keyAllows =
      !saver.key?.permissions ||
      (saver.key.permissions.task ?? []).includes("update");
    const rights = await memberStatements(workspaceId, saver.userId);
    if (!keyAllows || !rights || !satisfies(rights, { task: ["update"] })) {
      throw new HTTPException(403, {
        message:
          "Changing the record's task acts for you, so you need permission to edit tasks",
      });
    }
  }
  for (const action of rule.actions) {
    if (action.type !== "create_task") continue;
    const keyAllows =
      !saver.key?.permissions ||
      (saver.key.permissions.task ?? []).includes("create");
    if (
      !keyAllows ||
      !(await mayCreateTasksIn(workspaceId, saver.userId, action.projectId))
    ) {
      throw new HTTPException(403, {
        message:
          "Create task acts for you, so you need permission to create tasks in that project",
      });
    }
  }
}

async function assertValid(
  workspaceId: string,
  rule: WorkspaceRuleDefinition,
  saver: Saver,
) {
  const issues = await referenceIssues(workspaceId, rule, saver);
  if (issues.length > 0) {
    throw new HTTPException(400, { message: issues.join("; ") });
  }
  await assertMayCreateTasks(workspaceId, rule, saver);
}

function audit(
  workspaceId: string,
  action:
    | "automation.rule_created"
    | "automation.rule_updated"
    | "automation.rule_deleted",
  row: Pick<Row, "id" | "name">,
  metadata: Record<string, unknown> = {},
) {
  return recordAudit({
    workspaceId,
    action,
    target: { type: "workspace_automation_rule", id: row.id, label: row.name },
    metadata: { scope: "workspace", ...metadata },
  });
}

export async function listWorkspaceRules(workspaceId: string) {
  const rows = await db
    .select()
    .from(workspaceAutomationRuleTable)
    .where(eq(workspaceAutomationRuleTable.workspaceId, workspaceId))
    .orderBy(
      workspaceAutomationRuleTable.createdAt,
      workspaceAutomationRuleTable.id,
    );
  return {
    rules: rows
      .map(toRule)
      .filter((rule): rule is NonNullable<typeof rule> => rule !== null),
  };
}

export async function createWorkspaceRule(input: {
  workspaceId: string;
  userId: string;
  body: z.infer<typeof createWorkspaceRuleBody>;
  key?: SaverKey;
}) {
  const { workspaceId, userId, body } = input;
  await assertValid(workspaceId, body, { userId, key: input.key ?? null });
  const existing = await db
    .select({ id: workspaceAutomationRuleTable.id })
    .from(workspaceAutomationRuleTable)
    .where(eq(workspaceAutomationRuleTable.workspaceId, workspaceId))
    .limit(RULES_PER_WORKSPACE);
  if (existing.length >= RULES_PER_WORKSPACE) {
    throw new HTTPException(400, {
      message: `A workspace can have at most ${RULES_PER_WORKSPACE} automation rules`,
    });
  }
  const [row] = await db
    .insert(workspaceAutomationRuleTable)
    .values({
      workspaceId,
      name: body.name,
      enabled: body.enabled,
      triggerType: body.trigger.type,
      trigger: body.trigger,
      actions: body.actions,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning();
  if (!row) throw new HTTPException(500, { message: "Failed to save rule" });
  forgetWorkspaceRules(workspaceId);
  await audit(workspaceId, "automation.rule_created", row, {
    trigger: row.triggerType,
    enabled: row.enabled,
  });
  return savedRule(row);
}

export async function updateWorkspaceRule(input: {
  workspaceId: string;
  ruleId: string;
  userId: string;
  patch: z.infer<typeof updateWorkspaceRuleBody>;
  key?: SaverKey;
}) {
  const { workspaceId, ruleId, userId, patch } = input;
  const stored = await loadRule(workspaceId, ruleId);
  const current = storedDefinition(stored);
  const trigger = patch.trigger ?? current?.trigger;
  const actions = patch.actions ?? current?.actions;
  if (!trigger || !actions) {
    throw new HTTPException(400, {
      message: "This rule no longer fits: set its trigger and actions again",
    });
  }
  const next: WorkspaceRuleDefinition = {
    name: patch.name ?? stored.name,
    trigger,
    actions,
  };
  // Turning a rule off always works, even when what it names is gone. Only
  // a checked save (new trigger or actions, or turning it on) takes the
  // rule over: renaming or turning it off leaves it acting for the same
  // person.
  const checked =
    patch.trigger !== undefined ||
    patch.actions !== undefined ||
    patch.enabled === true;
  if (checked) {
    await assertValid(workspaceId, next, { userId, key: input.key ?? null });
  }
  const [row] = await db
    .update(workspaceAutomationRuleTable)
    .set({
      name: next.name,
      enabled: patch.enabled ?? stored.enabled,
      triggerType: next.trigger.type,
      trigger: next.trigger,
      actions: next.actions,
      updatedBy: checked ? userId : stored.updatedBy,
    })
    .where(eq(workspaceAutomationRuleTable.id, ruleId))
    .returning();
  if (!row) throw new HTTPException(404, { message: RULE_NOT_FOUND });
  forgetWorkspaceRules(workspaceId);
  await audit(workspaceId, "automation.rule_updated", row, {
    changed: Object.keys(patch),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
  });
  return savedRule(row);
}

export async function deleteWorkspaceRule(input: {
  workspaceId: string;
  ruleId: string;
}) {
  const row = await loadRule(input.workspaceId, input.ruleId);
  await db
    .delete(workspaceAutomationRuleTable)
    .where(eq(workspaceAutomationRuleTable.id, row.id));
  forgetWorkspaceRules(input.workspaceId);
  await audit(input.workspaceId, "automation.rule_deleted", row);
  return { id: row.id, deleted: true as const };
}

type RunActions = {
  type: string;
  status: "applied" | "unchanged" | "failed";
  error?: string;
}[];

export async function listWorkspaceRuleRuns(input: {
  workspaceId: string;
  userId: string;
  ruleId?: string;
  limit: number;
}) {
  const rows = await db
    .select({
      id: workspaceAutomationRunTable.id,
      ruleId: workspaceAutomationRunTable.ruleId,
      ruleName: workspaceAutomationRuleTable.name,
      triggerType: workspaceAutomationRunTable.triggerType,
      recordType: workspaceAutomationRunTable.recordType,
      recordId: workspaceAutomationRunTable.recordId,
      outcome: workspaceAutomationRunTable.outcome,
      error: workspaceAutomationRunTable.error,
      actions: workspaceAutomationRunTable.actions,
      createdAt: workspaceAutomationRunTable.createdAt,
    })
    .from(workspaceAutomationRunTable)
    .innerJoin(
      workspaceAutomationRuleTable,
      eq(workspaceAutomationRuleTable.id, workspaceAutomationRunTable.ruleId),
    )
    .where(
      and(
        eq(workspaceAutomationRunTable.workspaceId, input.workspaceId),
        input.ruleId
          ? eq(workspaceAutomationRunTable.ruleId, input.ruleId)
          : undefined,
      ),
    )
    .orderBy(
      desc(workspaceAutomationRunTable.createdAt),
      desc(workspaceAutomationRunTable.id),
    )
    .limit(input.limit);

  // Each record shows only when it exists and the caller may see it, by the
  // same rules as the record's own page.
  const viewer = await recordViewer(input.userId, input.workspaceId);
  const rights = await memberStatements(input.workspaceId, input.userId);
  const enabledApps = await enabledWorkspaceApps(input.workspaceId);
  const byType = new Map<string, Set<string>>();
  for (const row of rows) {
    const ids = byType.get(row.recordType) ?? new Set<string>();
    ids.add(row.recordId);
    byType.set(row.recordType, ids);
  }
  const shown = new Map<
    string,
    { id: string; number: string | null; title: string; path: string }
  >();
  for (const [type, ids] of byType) {
    const definition = getAppRecordType(type);
    if (
      !definition ||
      !rights ||
      !satisfies(rights, definition.permissions.read)
    ) {
      continue;
    }
    if (!isTypeInApps(definition, enabledApps)) continue;
    const summaries = await definition.load(input.workspaceId, [...ids]);
    for (const summary of await visibleSummaries(
      definition,
      viewer,
      summaries.values(),
    )) {
      shown.set(`${type}:${summary.id}`, {
        id: summary.id,
        number: summary.number,
        title: summary.title,
        path: summary.path,
      });
    }
  }
  return {
    runs: rows.map((row) => ({
      id: row.id,
      ruleId: row.ruleId,
      ruleName: row.ruleName,
      triggerType: row.triggerType,
      recordType: row.recordType,
      record: shown.get(`${row.recordType}:${row.recordId}`) ?? null,
      outcome: row.outcome,
      error: row.error,
      actions: (row.actions ?? []) as RunActions,
      createdAt: row.createdAt,
    })),
  };
}
