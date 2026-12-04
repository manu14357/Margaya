import { builtInRoles } from "@margaya/permissions";
import { and, eq, inArray } from "drizzle-orm";
import { normalizeDateTime } from "../custom-field/field-types";
import db from "../database";
import {
  agentTable,
  customFieldDefinitionTable,
  cycleTable,
  moduleTable,
  projectTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../database/schema";
import { canSeeProject } from "../project/visibility";
import { isValidDateString } from "../utils/calendar-date";
import { loadColumns } from "./facts";
import {
  type FieldFamily,
  fieldFamily,
  OPS_BY_FAMILY,
  orderedValue,
} from "./field-compare";
import { scheduleIssues } from "./schedule";
import {
  type AutomationConditionGroup,
  type AutomationRuleDefinition,
  type CustomFieldOp,
  LIST_OPS,
  NUMBER_OPS,
  TIME_OPS,
  unknownTemplateVariables,
} from "./vocabulary";

// A rule may only name things of its own project (columns, cycles,
// modules, custom fields) and people of its workspace; people an action
// assigns or notifies must also see the project, so a restricted project's
// rule never reaches outsiders. Checked on save and by the compiler; the
// engine checks people again when it runs. A create_task action may name
// another project of the workspace; its column and people are checked
// against that project, and whether the saver may create tasks there is
// checked by the save (controllers.ts) and again by every run.

type Refs = {
  columns: Map<string, string>;
  users: Map<string, string>;
  actionUsers: Map<string, string>;
  cycles: Map<string, string>;
  modules: Map<string, string>;
  fields: Map<string, string>;
  /** How conditions and the trigger use fields: checked against each type. */
  fieldUses: FieldUse[];
  agents: Map<string, string>;
  workspaceRoles: Map<string, string>;
};

type FieldUse = {
  fieldId: string;
  path: string;
  /** A condition's operator, or "crosses" for a trigger threshold. */
  op: CustomFieldOp | "crosses";
  unit?: "hours" | "days";
  value?: string;
};

const has = (list: readonly string[], op: string) => list.includes(op);

/** Problems with how one use fits its field's family. */
function fieldUseIssues(use: FieldUse, family: FieldFamily): string[] {
  if (use.op === "crosses") {
    return family === "number"
      ? []
      : [`${use.path}: a threshold needs a number field`];
  }
  if (!OPS_BY_FAMILY[family].includes(use.op)) {
    return [`${use.path}.op: not available for this field's type`];
  }
  if (use.unit === "hours" && family !== "datetime") {
    return [`${use.path}.unit: hours need a date-time field`];
  }
  if ((use.op === "before" || use.op === "after") && use.value) {
    const wantsDay = family === "date";
    const ok = wantsDay
      ? isValidDateString(use.value)
      : normalizeDateTime(use.value) !== null;
    if (!ok) {
      return [
        `${use.path}.value: ${wantsDay ? "enter a date (YYYY-MM-DD)" : "enter a date and time with an offset"}`,
      ];
    }
  }
  return [];
}

function add(
  map: Map<string, string>,
  ids: readonly string[] | undefined,
  path: string,
) {
  for (const [index, id] of (ids ?? []).entries()) {
    if (!map.has(id)) map.set(id, `${path}.${index}`);
  }
}

function collectConditions(
  group: AutomationConditionGroup,
  path: string,
  refs: Refs & { changeTrigger: boolean },
  issues: string[],
) {
  for (const [index, item] of group.conditions.entries()) {
    const at = `${path}.conditions.${index}`;
    if (!("field" in item)) {
      collectConditions(item as AutomationConditionGroup, at, refs, issues);
      continue;
    }
    switch (item.field) {
      case "status":
        add(refs.columns, item.columnIds, `${at}.columnIds`);
        break;
      case "assignee":
        if (
          (item.op === "is" || item.op === "is_not") &&
          !item.userIds?.length
        ) {
          issues.push(`${at}.userIds: choose at least one person`);
        }
        add(refs.users, item.userIds, `${at}.userIds`);
        break;
      case "estimate":
        if (
          (item.op === "gte" || item.op === "lte") &&
          item.value === undefined
        ) {
          issues.push(`${at}.value: enter the points to compare with`);
        }
        break;
      case "custom_field": {
        if (!refs.fields.has(item.fieldId)) {
          refs.fields.set(item.fieldId, `${at}.fieldId`);
        }
        refs.fieldUses.push({
          fieldId: item.fieldId,
          path: at,
          op: item.op,
          unit: item.unit,
          value: item.value,
        });
        const ordered = item.op === "between" || has(NUMBER_OPS, item.op);
        if (has(LIST_OPS, item.op)) {
          if (!item.values?.length) {
            issues.push(`${at}.values: choose at least one value`);
          }
        } else if (item.op === "within_next" || item.op === "within_last") {
          if (!item.amount || !item.unit) {
            issues.push(`${at}.amount: enter how many hours or days`);
          }
        } else if (has(TIME_OPS, item.op)) {
          if (!item.value) issues.push(`${at}.value: enter a date`);
        } else if (item.op === "contains" || item.op === "not_contains") {
          if (!item.value) issues.push(`${at}.value: enter some text`);
        } else if (ordered) {
          if (orderedValue(item.value) === null) {
            issues.push(`${at}.value: enter a number`);
          }
          if (item.op === "between" && orderedValue(item.to) === null) {
            issues.push(`${at}.to: enter a number`);
          }
        } else if (
          (item.op === "equals" || item.op === "not_equals") &&
          item.value === undefined
        ) {
          issues.push(`${at}.value: enter a value`);
        }
        if (item.previous && !refs.changeTrigger) {
          issues.push(
            `${at}.previous: only with the "custom field changed" trigger`,
          );
        }
        break;
      }
      default:
        break;
    }
  }
}

function collect(rule: AutomationRuleDefinition, issues: string[]): Refs {
  const refs: Refs = {
    columns: new Map(),
    users: new Map(),
    actionUsers: new Map(),
    cycles: new Map(),
    modules: new Map(),
    fields: new Map(),
    fieldUses: [],
    agents: new Map(),
    workspaceRoles: new Map(),
  };
  const { trigger } = rule;
  switch (trigger.type) {
    case "status_changed":
      add(refs.columns, trigger.from, "trigger.from");
      add(refs.columns, trigger.to, "trigger.to");
      break;
    case "assignee_added":
    case "assignee_removed":
      add(refs.users, trigger.userIds, "trigger.userIds");
      break;
    case "moved_to_cycle":
      add(refs.cycles, trigger.cycleIds, "trigger.cycleIds");
      break;
    case "moved_to_module":
      add(refs.modules, trigger.moduleIds, "trigger.moduleIds");
      break;
    case "custom_field_changed":
      if (trigger.fieldId) {
        refs.fields.set(trigger.fieldId, "trigger.fieldId");
        if (trigger.crosses) {
          refs.fieldUses.push({
            fieldId: trigger.fieldId,
            path: "trigger.crosses",
            op: "crosses",
          });
        }
      } else if (trigger.crosses) {
        issues.push("trigger.fieldId: a threshold needs a number field");
      }
      break;
    case "schedule":
      issues.push(...scheduleIssues(trigger));
      if (trigger.target === "project") {
        if (rule.conditions?.conditions.length) {
          issues.push(
            "conditions: a schedule that runs once has no task to check",
          );
        }
        for (const [index, action] of rule.actions.entries()) {
          if (action.type !== "create_task") {
            issues.push(
              `actions.${index}: a schedule that runs once can only create tasks`,
            );
          }
        }
      }
      break;
    default:
      break;
  }
  if (rule.conditions) {
    collectConditions(
      rule.conditions,
      "conditions",
      { ...refs, changeTrigger: trigger.type === "custom_field_changed" },
      issues,
    );
  }
  for (const [index, action] of rule.actions.entries()) {
    const at = `actions.${index}`;
    switch (action.type) {
      case "set_status":
        add(refs.columns, [action.columnId], `${at}.columnId`);
        break;
      case "assign":
      case "unassign":
        add(refs.actionUsers, action.userIds, `${at}.userIds`);
        break;
      case "notify":
        add(refs.actionUsers, action.userIds, `${at}.userIds`);
        for (const [roleIndex, role] of (
          action.workspaceRoles ?? []
        ).entries()) {
          if (!refs.workspaceRoles.has(role)) {
            refs.workspaceRoles.set(role, `${at}.workspaceRoles.${roleIndex}`);
          }
        }
        if (
          !action.userIds?.length &&
          !action.roles?.length &&
          !action.workspaceRoles?.length
        ) {
          issues.push(`${at}: choose people or roles to notify`);
        }
        break;
      case "move_to_cycle":
        add(refs.cycles, [action.cycleId], `${at}.cycleId`);
        break;
      case "move_to_module":
        add(refs.modules, [action.moduleId], `${at}.moduleId`);
        break;
      case "run_agent":
        if (!refs.agents.has(action.agentId)) {
          refs.agents.set(action.agentId, `${at}.agentId`);
        }
        break;
      default:
        break;
    }
    const texts = actionTexts(action);
    for (const text of texts) {
      const unknown = unknownTemplateVariables(text);
      if (unknown.length > 0) {
        issues.push(
          `${at}: unknown variable ${unknown.map((name) => `{{${name}}}`).join(", ")}`,
        );
      }
    }
  }
  return refs;
}

/** The template texts an action carries. */
export function actionTexts(
  action: AutomationRuleDefinition["actions"][number],
): string[] {
  switch (action.type) {
    case "add_comment":
      return [action.template];
    case "create_subtask":
      return [action.title];
    case "notify":
      return action.message ? [action.message] : [];
    case "run_agent":
      return [action.prompt];
    case "create_task":
      return action.description
        ? [action.title, action.description]
        : [action.title];
    default:
      return [];
  }
}

async function existing(
  ids: string[],
  load: (ids: string[]) => Promise<{ id: string }[]>,
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  return new Set((await load(ids)).map((row) => row.id));
}

/** Problems with a rule's references for this project; empty when fine. */
export async function ruleReferenceIssues(
  projectId: string,
  rule: AutomationRuleDefinition,
): Promise<string[]> {
  const issues: string[] = [];
  const refs = collect(rule, issues);

  const [project] = await db
    .select({ workspaceId: projectTable.workspaceId })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  if (!project) return ["projectId: project not found"];

  const columns = await loadColumns(projectId);
  const byId = new Map(columns.map((column) => [column.id, column]));
  for (const [id, path] of refs.columns) {
    if (!byId.has(id)) issues.push(`${path}: not a column of this project`);
  }
  for (const [index, action] of rule.actions.entries()) {
    if (
      action.type === "set_status" &&
      byId.get(action.columnId)?.group === "triage"
    ) {
      issues.push(
        `actions.${index}.columnId: tasks can't be moved into triage`,
      );
    }
  }

  const userIds = [
    ...new Set([...refs.users.keys(), ...refs.actionUsers.keys()]),
  ];
  const members = await existing(userIds, (ids) =>
    db
      .select({ id: workspaceUserTable.userId })
      .from(workspaceUserTable)
      .where(
        and(
          eq(workspaceUserTable.workspaceId, project.workspaceId),
          inArray(workspaceUserTable.userId, ids),
        ),
      ),
  );
  for (const [id, path] of [...refs.users, ...refs.actionUsers]) {
    if (!members.has(id))
      issues.push(`${path}: not a member of this workspace`);
  }
  for (const [id, path] of refs.actionUsers) {
    if (members.has(id) && !(await canSeeProject(id, projectId))) {
      issues.push(`${path}: this person can't see the project`);
    }
  }

  const cycles = await existing([...refs.cycles.keys()], (ids) =>
    db
      .select({ id: cycleTable.id })
      .from(cycleTable)
      .where(
        and(eq(cycleTable.projectId, projectId), inArray(cycleTable.id, ids)),
      ),
  );
  for (const [id, path] of refs.cycles) {
    if (!cycles.has(id)) issues.push(`${path}: not a cycle of this project`);
  }

  const modules = await existing([...refs.modules.keys()], (ids) =>
    db
      .select({ id: moduleTable.id })
      .from(moduleTable)
      .where(
        and(eq(moduleTable.projectId, projectId), inArray(moduleTable.id, ids)),
      ),
  );
  for (const [id, path] of refs.modules) {
    if (!modules.has(id)) issues.push(`${path}: not a module of this project`);
  }

  const fieldIds = [...refs.fields.keys()];
  const fields = new Map(
    fieldIds.length === 0
      ? []
      : (
          await db
            .select({
              id: customFieldDefinitionTable.id,
              type: customFieldDefinitionTable.type,
              formula: customFieldDefinitionTable.formula,
            })
            .from(customFieldDefinitionTable)
            .where(
              and(
                eq(customFieldDefinitionTable.projectId, projectId),
                inArray(customFieldDefinitionTable.id, fieldIds),
              ),
            )
        ).map((row) => [
          row.id,
          fieldFamily(row.type, row.formula?.result ?? null),
        ]),
  );
  for (const [id, path] of refs.fields) {
    if (!fields.has(id))
      issues.push(`${path}: not a custom field of this project`);
  }
  // Each operator fits some field types (field-compare.ts).
  for (const use of refs.fieldUses) {
    const family = fields.get(use.fieldId);
    if (family) issues.push(...fieldUseIssues(use, family));
  }

  if (refs.workspaceRoles.size > 0) {
    const custom = new Set(
      (
        await db
          .select({ role: workspaceRoleTable.role })
          .from(workspaceRoleTable)
          .where(eq(workspaceRoleTable.workspaceId, project.workspaceId))
      ).map((row) => row.role),
    );
    for (const [role, path] of refs.workspaceRoles) {
      if (!(role in builtInRoles) && !custom.has(role)) {
        issues.push(`${path}: not a role of this workspace`);
      }
    }
  }

  issues.push(
    ...(await createTaskIssues(project.workspaceId, projectId, rule, columns)),
  );

  if (refs.agents.size > 0) {
    const agents = await db
      .select({ id: agentTable.id, projectIds: agentTable.projectIds })
      .from(agentTable)
      .where(
        and(
          eq(agentTable.workspaceId, project.workspaceId),
          inArray(agentTable.id, [...refs.agents.keys()]),
        ),
      );
    const byAgent = new Map(agents.map((agent) => [agent.id, agent]));
    for (const [id, path] of refs.agents) {
      const agent = byAgent.get(id);
      if (!agent) issues.push(`${path}: not an agent of this workspace`);
      else if (agent.projectIds && !agent.projectIds.includes(projectId)) {
        issues.push(`${path}: this agent isn't set up to work in this project`);
      }
    }
  }

  return issues;
}

/**
 * create_task: the target project is a live project of the same workspace,
 * the column one of its own (not triage), the people members who see it.
 */
async function createTaskIssues(
  workspaceId: string,
  projectId: string,
  rule: AutomationRuleDefinition,
  homeColumns: Awaited<ReturnType<typeof loadColumns>>,
): Promise<string[]> {
  const issues: string[] = [];
  for (const [index, action] of rule.actions.entries()) {
    if (action.type !== "create_task") continue;
    const at = `actions.${index}`;
    const targetId = action.projectId ?? projectId;
    if (targetId !== projectId) {
      const [target] = await db
        .select({
          workspaceId: projectTable.workspaceId,
          archivedAt: projectTable.archivedAt,
          deletedAt: projectTable.deletedAt,
        })
        .from(projectTable)
        .where(eq(projectTable.id, targetId))
        .limit(1);
      if (
        !target ||
        target.workspaceId !== workspaceId ||
        target.archivedAt ||
        target.deletedAt
      ) {
        issues.push(`${at}.projectId: project not found`);
        continue;
      }
    }
    const columns =
      targetId === projectId ? homeColumns : await loadColumns(targetId);
    if (action.columnId) {
      const column = columns.find((entry) => entry.id === action.columnId);
      if (!column) {
        issues.push(`${at}.columnId: not a column of the target project`);
      } else if (column.group === "triage") {
        issues.push(`${at}.columnId: tasks can't be created into triage`);
      }
    } else if (
      !columns.some((entry) => entry.group !== "triage" && !entry.isFinal)
    ) {
      issues.push(`${at}.columnId: the target project has no open column`);
    }
    const people = [...new Set(action.assigneeIds ?? [])];
    if (people.length > 0) {
      const members = new Set(
        (
          await db
            .select({ id: workspaceUserTable.userId })
            .from(workspaceUserTable)
            .where(
              and(
                eq(workspaceUserTable.workspaceId, workspaceId),
                inArray(workspaceUserTable.userId, people),
              ),
            )
        ).map((row) => row.id),
      );
      for (const [personIndex, userId] of people.entries()) {
        const path = `${at}.assigneeIds.${personIndex}`;
        if (!members.has(userId)) {
          issues.push(`${path}: not a member of this workspace`);
        } else if (!(await canSeeProject(userId, targetId))) {
          issues.push(`${path}: this person can't see the target project`);
        }
      }
    }
  }
  return issues;
}
