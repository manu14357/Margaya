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
import { publishEvent } from "../events";
import type { ApiKey, z } from "../openapi";
import { canSeeProject } from "../project/visibility";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import {
  forgetWorkspaceRules,
  RetryRefusedError,
  retryWorkspaceRun,
} from "./engine";
import {
  flowActions,
  flowIssues,
  type WorkspaceFlow,
  workspaceFlowSchema,
} from "./flow";
import { chatDestinations, webhookDestinations } from "./outbound";
import type {
  createWorkspaceRuleBody,
  updateWorkspaceRuleBody,
} from "./schema";
import {
  changesDefinition,
  loadRuleVersion,
  recordRuleVersion,
  versionDefinition,
} from "./versions";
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
  let flow: WorkspaceFlow | null = null;
  if (row.flow) {
    const parsed = workspaceFlowSchema.safeParse(row.flow);
    if (!parsed.success) return null;
    flow = parsed.data;
  }
  return { trigger: trigger.data, actions: actions.data, flow };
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
    flow: definition.flow,
    templateKey: row.templateKey,
    turnedOffReason: (row.turnedOffReason ?? null) as "failing" | null,
    failureStreak: row.failureStreak,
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
      | "waiting"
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
    if (action.type === "post_to_chat") {
      texts.push([`${at}.message`, action.message]);
      const chat = (await chatDestinations(workspaceId)).find(
        (entry) => entry.id === action.integrationId,
      );
      if (
        !chat ||
        !(await projectVisible(workspaceId, chat.projectId, saver))
      ) {
        issues.push(`${at}.integrationId: chat integration not found`);
      }
    }
    if (action.type === "send_webhook") {
      texts.push([`${at}.message`, action.message]);
      const hooks = await webhookDestinations(workspaceId);
      if (!hooks.some((hook) => hook.id === action.webhookId)) {
        issues.push(`${at}.webhookId: webhook not found`);
      }
    }
    if (action.type === "assign_task") {
      for (const [userIndex, userId] of action.userIds.entries()) {
        if (!userIds.has(userId))
          userIds.set(userId, `${at}.userIds.${userIndex}`);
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
 * target project for them and their API key, the set-task actions need
 * task:update and "assign" needs task:assign (checked again per project when
 * the rule runs).
 */
async function assertMayCreateTasks(
  workspaceId: string,
  rule: WorkspaceRuleDefinition,
  saver: Saver,
) {
  const needed = [
    {
      right: "update",
      used: rule.actions.some((action) => action.type.startsWith("set_task_")),
      message:
        "Changing the record's task acts for you, so you need permission to edit tasks",
    },
    {
      right: "assign",
      used: rule.actions.some((action) => action.type === "assign_task"),
      message:
        "Assigning the record's task acts for you, so you need permission to assign tasks",
    },
  ].filter((entry) => entry.used);
  if (needed.length > 0) {
    const rights = await memberStatements(workspaceId, saver.userId);
    for (const { right, message } of needed) {
      const keyAllows =
        !saver.key?.permissions ||
        (saver.key.permissions.task ?? []).includes(right);
      if (!keyAllows || !rights || !satisfies(rights, { task: [right] })) {
        throw new HTTPException(403, { message });
      }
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

/** Ids only: open Automation screens refetch (subscribers.ts hints them). */
function announceRule(workspaceId: string, ruleId: string) {
  void publishEvent("workspace_automation.rule_changed", {
    workspaceId,
    ruleId,
  }).catch(() => undefined);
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

/**
 * The actions a rule stores: a canvas rule's come from its steps (after the
 * canvas's shape is checked), a list rule's are sent as they are.
 */
function actionsOf(
  actions: WorkspaceRuleDefinition["actions"] | undefined,
  flow: WorkspaceFlow | null | undefined,
): WorkspaceRuleDefinition["actions"] {
  if (flow) {
    const issues = flowIssues(flow);
    if (issues.length > 0) {
      throw new HTTPException(400, { message: issues.join("; ") });
    }
    return flowActions(flow);
  }
  if (!actions?.length) {
    throw new HTTPException(400, { message: "actions: add at least one" });
  }
  if (actions.length > 5) {
    throw new HTTPException(400, {
      message: "actions: a list rule has at most 5; use the canvas for more",
    });
  }
  return actions;
}

export async function createWorkspaceRule(input: {
  workspaceId: string;
  userId: string;
  body: z.infer<typeof createWorkspaceRuleBody>;
  key?: SaverKey;
  /** The ready-made automation it comes from (templates.ts). */
  templateKey?: string | null;
}) {
  const { workspaceId, userId, body } = input;
  const flow = body.flow ?? null;
  const definition: WorkspaceRuleDefinition = {
    name: body.name,
    trigger: body.trigger,
    actions: actionsOf(body.actions, flow),
  };
  await assertValid(workspaceId, definition, {
    userId,
    key: input.key ?? null,
  });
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
      actions: definition.actions,
      flow,
      templateKey: input.templateKey ?? null,
      createdBy: userId,
      updatedBy: userId,
    })
    .returning();
  if (!row) throw new HTTPException(500, { message: "Failed to save rule" });
  await recordRuleVersion(row, userId);
  forgetWorkspaceRules(workspaceId);
  await audit(workspaceId, "automation.rule_created", row, {
    trigger: row.triggerType,
    enabled: row.enabled,
    canvas: flow !== null,
    ...(row.templateKey ? { template: row.templateKey } : {}),
  });
  announceRule(workspaceId, row.id);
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
  // Actions alone, or flow: null, make it a list rule; a flow makes it a
  // canvas rule; neither keeps what it is.
  const flow =
    patch.flow !== undefined
      ? patch.flow
      : patch.actions !== undefined
        ? null
        : (current?.flow ?? null);
  const listActions = patch.actions ?? current?.actions;
  if (!trigger || (!flow && !listActions)) {
    throw new HTTPException(400, {
      message: "This rule no longer fits: set its trigger and actions again",
    });
  }
  const shapeChanged = patch.flow !== undefined || patch.actions !== undefined;
  const next: WorkspaceRuleDefinition = {
    name: patch.name ?? stored.name,
    trigger,
    actions: shapeChanged ? actionsOf(listActions, flow) : (listActions ?? []),
  };
  // Turning a rule off always works, even when what it names is gone. Only
  // a checked save (new trigger or actions, or turning it on) takes the
  // rule over: renaming or turning it off leaves it acting for the same
  // person.
  const checked =
    patch.trigger !== undefined ||
    patch.actions !== undefined ||
    patch.flow !== undefined ||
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
      flow,
      updatedBy: checked ? userId : stored.updatedBy,
      // A checked save starts the failure count again; turning it on clears
      // why it turned itself off.
      ...(checked ? { failureStreak: 0 } : {}),
      ...(patch.enabled === true ? { turnedOffReason: null } : {}),
    })
    .where(eq(workspaceAutomationRuleTable.id, ruleId))
    .returning();
  if (!row) throw new HTTPException(404, { message: RULE_NOT_FOUND });
  if (changesDefinition(stored, row)) await recordRuleVersion(row, userId);
  forgetWorkspaceRules(workspaceId);
  await audit(workspaceId, "automation.rule_updated", row, {
    changed: Object.keys(patch),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
  });
  announceRule(workspaceId, row.id);
  return savedRule(row);
}

/**
 * Brings back an earlier version: an ordinary checked save of its name,
 * trigger and actions or canvas, so it acts for whoever restores it and
 * becomes the newest version. The on/off switch stays as it is.
 */
export async function restoreWorkspaceRuleVersion(input: {
  workspaceId: string;
  ruleId: string;
  versionId: string;
  userId: string;
  key?: SaverKey;
}) {
  const stored = await loadRuleVersion(
    input.workspaceId,
    input.ruleId,
    input.versionId,
  );
  const definition = versionDefinition(stored);
  if (!definition) {
    throw new HTTPException(409, {
      message: "This version no longer fits what rules can do",
    });
  }
  return updateWorkspaceRule({
    workspaceId: input.workspaceId,
    ruleId: input.ruleId,
    userId: input.userId,
    key: input.key,
    patch: definition.flow
      ? {
          name: definition.name,
          trigger: definition.trigger,
          flow: definition.flow,
        }
      : {
          name: definition.name,
          trigger: definition.trigger,
          actions: definition.actions,
          flow: null,
        },
  });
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
  announceRule(input.workspaceId, row.id);
  return { id: row.id, deleted: true as const };
}

type RunActions = {
  type: string;
  status: "applied" | "unchanged" | "failed";
  error?: string;
}[];

type RunSteps = {
  node: string;
  kind: "action" | "condition" | "wait";
  type: string;
  status: "applied" | "unchanged" | "failed" | "yes" | "no" | "waiting";
  error?: string;
}[];

export async function listWorkspaceRuleRuns(input: {
  workspaceId: string;
  userId: string;
  ruleId?: string;
  /** One run only (after a retry). */
  runId?: string;
  limit: number;
  /** The request's own rights: an API key can hold less than its person. */
  can: (permissions: Record<string, string[]>) => boolean;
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
      steps: workspaceAutomationRunTable.steps,
      retryOf: workspaceAutomationRunTable.retryOf,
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
        input.runId
          ? eq(workspaceAutomationRunTable.id, input.runId)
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
    if (!definition || !input.can(definition.permissions.read)) continue;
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
      steps: (row.steps ?? []) as RunSteps,
      retryOf: row.retryOf,
      createdAt: row.createdAt,
    })),
  };
}

const RETRY_MESSAGES: Record<string, [number, string]> = {
  RUN_NOT_FOUND: [404, "Run not found"],
  NOT_FAILED: [409, "Only a failed run can be retried"],
  RULE_UNREADABLE: [
    409,
    "This rule no longer fits: open it, set its steps again and save",
  ],
  APP_OFF: [409, "The record's app is off"],
};

/** Retries a failed run; answers the new run as the history shows it. */
export async function retryWorkspaceRuleRun(input: {
  workspaceId: string;
  runId: string;
  userId: string;
  /** The request's own rights: an API key can hold less than its person. */
  can: (permissions: Record<string, string[]>) => boolean;
}) {
  let newRunId: string;
  try {
    newRunId = await retryWorkspaceRun({
      workspaceId: input.workspaceId,
      runId: input.runId,
    });
  } catch (error) {
    if (error instanceof RetryRefusedError) {
      const [status, message] = RETRY_MESSAGES[error.message] ?? [
        409,
        "This run cannot be retried",
      ];
      throw new HTTPException(status as 404 | 409, { message });
    }
    throw error;
  }
  const [run] = (
    await listWorkspaceRuleRuns({
      workspaceId: input.workspaceId,
      userId: input.userId,
      runId: newRunId,
      limit: 1,
      can: input.can,
    })
  ).runs;
  if (!run) throw new HTTPException(500, { message: "Retry was not logged" });
  await recordAudit({
    workspaceId: input.workspaceId,
    action: "automation.run_retried",
    target: {
      type: "workspace_automation_rule",
      id: run.ruleId,
      label: run.ruleName,
    },
    metadata: {
      scope: "workspace",
      runId: input.runId,
      newRunId,
      outcome: run.outcome,
    },
  });
  return run;
}
