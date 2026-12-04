import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import createComment from "../activity/controllers/create-comment";
import {
  memberStatements,
  principalProjectAllows,
  satisfies,
} from "../ai-agent/rights";
import { enqueueAutomationRun } from "../ai-agent/triggers";
import setTaskCycle from "../cycle/controllers/set-task-cycle";
import db from "../database";
import {
  cycleTaskTable,
  labelTable,
  moduleTable,
  projectTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import createLabel from "../label/controllers/create-label";
import unassignLabelFromTask from "../label/controllers/unassign-label-from-task";
import { addModuleTasks } from "../module/controllers/module-tasks";
import { writeTaskNotifications } from "../notification/recipients";
import { canSeeProject } from "../project/visibility";
import createTask from "../task/controllers/create-task";
import { updateTaskAssigneesController } from "../task/controllers/update-task-assignees";
import updateTaskDueDate from "../task/controllers/update-task-due-date";
import updateTaskPriority from "../task/controllers/update-task-priority";
import updateTaskStatus from "../task/controllers/update-task-status";
import createTaskRelation from "../task-relation/controllers/create-task-relation";
import { splitRoles } from "../utils/role-ceiling";
import { startOfLocalDayUtc, todayInTimezone } from "../utils/zoned-date";
import { AUTOMATION_ACTOR } from "./context";
import { renderTemplate } from "./evaluate";
import {
  type LoadedTask,
  loadColumns,
  type ProjectColumn,
  type ProjectFacts,
} from "./facts";
import type { AutomationAction } from "./vocabulary";

// Each action goes through the existing controller a person's change would
// use, with the system actor, so validation, history, events, realtime,
// notifications and integrations behave exactly as for a person.

export type ActionStatus = "applied" | "unchanged" | "failed";
export type ActionResult = {
  type: AutomationAction["type"];
  status: ActionStatus;
  error?: string;
};

export type ActionContext = {
  /** Null for a scheduled run without a task (create_task only). */
  task: LoadedTask | null;
  /** The rule's project; taken from the task when left out. */
  project?: Pick<
    ProjectFacts,
    "id" | "workspaceId" | "name" | "slug" | "timezone"
  >;
  columns: readonly ProjectColumn[];
  ruleName: string;
  ruleId?: string;
  /** Who last saved the rule: the person run_agent acts for. */
  ruleOwnerId?: string | null;
  /** An agent's change started this chain: run_agent does nothing. */
  causedByAgent?: boolean;
  /** Told the id of every task create_task makes. */
  onCreated?: (taskId: string) => void;
};

/** At most this many people a notify reaches through workspace roles. */
export const MAX_ROLE_RECIPIENTS = 50;

/** Neutral grey, used when a new label name has no colour yet. */
const DEFAULT_LABEL_COLOR = "#94a3b8";

class ActionError extends Error {}

function projectOf(ctx: ActionContext) {
  if (ctx.project) return ctx.project;
  if (!ctx.task) throw new ActionError("NO_TASK");
  return {
    id: ctx.task.projectId,
    workspaceId: ctx.task.workspaceId,
    name: ctx.task.projectName,
    slug: ctx.task.projectSlug,
    timezone: ctx.task.timezone,
  };
}

function statusName(ctx: ActionContext): string {
  const status = ctx.task?.status ?? "";
  return ctx.columns.find((column) => column.slug === status)?.name ?? status;
}

function fill(
  ctx: ActionContext,
  text: string,
  escapeValues = true,
  now: Date = new Date(),
): string {
  const project = projectOf(ctx);
  return renderTemplate(
    text,
    {
      task: ctx.task,
      statusName: statusName(ctx),
      ruleName: ctx.ruleName,
      projectName: project.name,
      today: todayInTimezone(project.timezone, now),
    },
    { escape: escapeValues },
  );
}

/**
 * Whether a person may create tasks in a project: a workspace role with
 * task:create, they see the project, and a restricted project's role (if
 * any) grants it too.
 */
export async function mayCreateTasksIn(
  workspaceId: string,
  userId: string,
  projectId: string,
): Promise<boolean> {
  const rights = await memberStatements(workspaceId, userId);
  if (!rights || !satisfies(rights, { task: ["create"] })) return false;
  return principalProjectAllows(workspaceId, userId, projectId, {
    task: ["create"],
  });
}

/** Members holding one of the workspace roles, at most MAX_ROLE_RECIPIENTS. */
async function membersWithRoles(
  workspaceId: string,
  roles: readonly string[],
): Promise<string[]> {
  if (roles.length === 0) return [];
  const wanted = new Set(roles.map((role) => role.toLowerCase()));
  const members = await db
    .select({
      userId: workspaceUserTable.userId,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .where(eq(workspaceUserTable.workspaceId, workspaceId));
  return members
    .filter((member) =>
      splitRoles(member.role).some((role) => wanted.has(role.toLowerCase())),
    )
    .map((member) => member.userId)
    .slice(0, MAX_ROLE_RECIPIENTS);
}

/** People who are still members and see the project (restricted ones too). */
async function reachable(
  userIds: readonly string[],
  projectId: string,
): Promise<string[]> {
  const out: string[] = [];
  for (const userId of new Set(userIds)) {
    if (await canSeeProject(userId, projectId)) out.push(userId);
  }
  return out;
}

function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(Date.UTC(year, month - 1, date + days))
    .toISOString()
    .slice(0, 10);
}

const RELATION_OF_LINK = {
  related: "related",
  blocks: "blocks",
  blocked_by: "blocked_by",
} as const;

async function labelColor(workspaceId: string, name: string) {
  const [known] = await db
    .select({ color: labelTable.color })
    .from(labelTable)
    .where(
      and(eq(labelTable.workspaceId, workspaceId), eq(labelTable.name, name)),
    )
    .orderBy(labelTable.createdAt)
    .limit(1);
  return known?.color ?? DEFAULT_LABEL_COLOR;
}

/**
 * create_task: a new task in this project or another live project of the
 * same workspace, through the ordinary create path (events, activity,
 * realtime, notifications). The rule's owner must still be allowed to
 * create tasks there on every run. Returns an error code for a link that
 * could not be made; the task itself stays.
 */
async function createLinkedTask(
  action: Extract<AutomationAction, { type: "create_task" }>,
  ctx: ActionContext,
  now: Date,
): Promise<string | undefined> {
  const home = projectOf(ctx);
  const targetId = action.projectId ?? home.id;
  const [target] = await db
    .select({
      id: projectTable.id,
      workspaceId: projectTable.workspaceId,
      archivedAt: projectTable.archivedAt,
      deletedAt: projectTable.deletedAt,
    })
    .from(projectTable)
    .where(eq(projectTable.id, targetId))
    .limit(1);
  // Never another workspace; a gone or archived project reads as missing.
  if (
    !target ||
    target.workspaceId !== home.workspaceId ||
    target.archivedAt ||
    target.deletedAt
  ) {
    throw new ActionError("PROJECT_NOT_FOUND");
  }
  if (!ctx.ruleOwnerId) throw new ActionError("NO_RULE_OWNER");
  if (!(await mayCreateTasksIn(home.workspaceId, ctx.ruleOwnerId, target.id))) {
    throw new ActionError("NOT_ALLOWED");
  }

  const columns =
    target.id === home.id ? ctx.columns : await loadColumns(target.id);
  const column = action.columnId
    ? columns.find((entry) => entry.id === action.columnId)
    : columns.find((entry) => entry.group !== "triage" && !entry.isFinal);
  if (!column || column.group === "triage") {
    throw new ActionError("COLUMN_NOT_FOUND");
  }

  const assigneeIds = action.assigneeIds?.length
    ? await reachable(action.assigneeIds, target.id)
    : [];
  const title =
    fill(ctx, action.title, false, now).trim().slice(0, 200) || ctx.ruleName;
  const dueDate =
    action.dueInDays === undefined
      ? undefined
      : startOfLocalDayUtc(
          addDays(todayInTimezone(home.timezone, now), action.dueInDays),
          home.timezone,
        );
  const created = await createTask({
    projectId: target.id,
    currentUserId: AUTOMATION_ACTOR,
    title,
    status: column.slug,
    assigneeIds,
    ...(action.description
      ? { description: fill(ctx, action.description, true, now) }
      : {}),
    ...(action.priority ? { priority: action.priority } : {}),
    ...(dueDate ? { dueDate } : {}),
  });
  ctx.onCreated?.(created.id);

  for (const name of new Set(action.labels ?? [])) {
    await createLabel(
      name,
      await labelColor(home.workspaceId, name),
      created.id,
      home.workspaceId,
      AUTOMATION_ACTOR,
    );
  }

  const link = action.link ?? "related";
  if (ctx.task && link !== "none") {
    try {
      await createTaskRelation({
        sourceTaskId: created.id,
        targetTaskId: ctx.task.id,
        relationType: RELATION_OF_LINK[link],
        userId: AUTOMATION_ACTOR,
        workspaceId: home.workspaceId,
      });
    } catch {
      // For example a source task still in triage, which takes no links.
      return "LINK_FAILED";
    }
  }
  return undefined;
}

/** Runs one action on the context's task. Throws on failure. */
async function apply(
  action: AutomationAction,
  ctx: ActionContext,
  now: Date,
): Promise<ActionStatus> {
  if (!ctx.task) throw new ActionError("NO_TASK");
  const task = ctx.task;
  switch (action.type) {
    case "set_status": {
      const column = ctx.columns.find((entry) => entry.id === action.columnId);
      if (!column || column.group === "triage") {
        throw new ActionError("COLUMN_NOT_FOUND");
      }
      if (task.status === column.slug) return "unchanged";
      await updateTaskStatus({
        id: task.id,
        status: column.slug,
        currentUserId: AUTOMATION_ACTOR,
      });
      return "applied";
    }
    case "assign": {
      const add = (await reachable(action.userIds, task.projectId)).filter(
        (userId) => !task.assigneeIds.includes(userId),
      );
      if (add.length === 0) return "unchanged";
      await updateTaskAssigneesController({
        id: task.id,
        add,
        currentUserId: AUTOMATION_ACTOR,
      });
      return "applied";
    }
    case "unassign": {
      const remove =
        action.userIds.length === 0
          ? [...task.assigneeIds]
          : action.userIds.filter((userId) =>
              task.assigneeIds.includes(userId),
            );
      if (remove.length === 0) return "unchanged";
      await updateTaskAssigneesController({
        id: task.id,
        remove,
        currentUserId: AUTOMATION_ACTOR,
      });
      return "applied";
    }
    case "add_label": {
      if (task.labels.includes(action.label)) return "unchanged";
      await createLabel(
        action.label,
        await labelColor(task.workspaceId, action.label),
        task.id,
        task.workspaceId,
        AUTOMATION_ACTOR,
      );
      return "applied";
    }
    case "remove_label": {
      const rows = await db
        .select({ id: labelTable.id })
        .from(labelTable)
        .where(
          and(
            eq(labelTable.taskId, task.id),
            eq(labelTable.name, action.label),
          ),
        );
      if (rows.length === 0) return "unchanged";
      for (const row of rows) {
        await unassignLabelFromTask(row.id, AUTOMATION_ACTOR);
      }
      return "applied";
    }
    case "set_priority": {
      if (task.priority === action.priority) return "unchanged";
      await updateTaskPriority({
        id: task.id,
        priority: action.priority,
        currentUserId: AUTOMATION_ACTOR,
      });
      return "applied";
    }
    case "set_due_date": {
      const day = addDays(
        todayInTimezone(task.timezone, now),
        action.offsetDays,
      );
      const dueDate = startOfLocalDayUtc(day, task.timezone);
      if (task.dueDate?.getTime() === dueDate.getTime()) return "unchanged";
      await updateTaskDueDate({
        id: task.id,
        dueDate,
        currentUserId: AUTOMATION_ACTOR,
      });
      return "applied";
    }
    case "add_comment": {
      await createComment(
        task.id,
        AUTOMATION_ACTOR,
        fill(ctx, action.template),
        undefined,
        {
          parseMentions: false,
        },
      );
      return "applied";
    }
    case "move_to_cycle": {
      const [current] = await db
        .select({ cycleId: cycleTaskTable.cycleId })
        .from(cycleTaskTable)
        .where(eq(cycleTaskTable.taskId, task.id))
        .limit(1);
      if (current?.cycleId === action.cycleId) return "unchanged";
      await setTaskCycle({
        taskId: task.id,
        cycleId: action.cycleId,
        workspaceId: task.workspaceId,
        userId: AUTOMATION_ACTOR,
      });
      return "applied";
    }
    case "move_to_module": {
      const [found] = await db
        .select({ projectId: moduleTable.projectId })
        .from(moduleTable)
        .where(
          and(
            eq(moduleTable.id, action.moduleId),
            isNull(moduleTable.archivedAt),
          ),
        )
        .limit(1);
      if (found?.projectId !== task.projectId) {
        throw new ActionError("MODULE_NOT_FOUND");
      }
      const change = await addModuleTasks({
        moduleId: action.moduleId,
        userId: AUTOMATION_ACTOR,
        taskIds: [task.id],
      });
      if (change.added.length > 0) return "applied";
      if (change.unchanged.length > 0) return "unchanged";
      throw new ActionError("TASK_NOT_PLANNABLE");
    }
    case "create_subtask": {
      const column = ctx.columns.find(
        (entry) => entry.group !== "triage" && !entry.isFinal,
      );
      if (!column) throw new ActionError("COLUMN_NOT_FOUND");
      await createTask({
        projectId: task.projectId,
        currentUserId: AUTOMATION_ACTOR,
        title: fill(ctx, action.title, false).slice(0, 200),
        status: column.slug,
        assigneeIds: [],
        parentId: task.id,
      });
      return "applied";
    }
    case "run_agent": {
      // Agents never start agents, even through a rule: no loops.
      if (ctx.causedByAgent) return "unchanged";
      if (!ctx.ruleOwnerId) throw new ActionError("NO_RULE_OWNER");
      const run = await enqueueAutomationRun({
        workspaceId: task.workspaceId,
        projectId: task.projectId,
        taskId: task.id,
        agentId: action.agentId,
        principalUserId: ctx.ruleOwnerId,
        ruleId: ctx.ruleId ?? null,
        prompt: fill(ctx, action.prompt, false),
      });
      if (run === "AGENT_UNAVAILABLE") {
        throw new ActionError("AGENT_UNAVAILABLE");
      }
      if (run === "AI_DISABLED") throw new ActionError("AI_DISABLED");
      if (run === "AI_USE_DENIED") throw new ActionError("AI_USE_DENIED");
      return "applied";
    }
    case "create_task":
      // Handled before a task is required (runActions).
      throw new ActionError("NO_TASK");
    case "notify": {
      const roles = new Set(action.roles ?? []);
      const candidates = [
        ...(action.userIds ?? []),
        ...(roles.has("assignees") ? task.assigneeIds : []),
        ...(roles.has("creator") && task.createdBy ? [task.createdBy] : []),
        ...(roles.has("lead") && task.leadId ? [task.leadId] : []),
        ...(await membersWithRoles(
          task.workspaceId,
          action.workspaceRoles ?? [],
        )),
      ];
      // Agents read no inbox; they are never notified.
      const humans = candidates.length
        ? await db
            .select({ id: userTable.id })
            .from(userTable)
            .where(
              and(
                inArray(userTable.id, [...new Set(candidates)]),
                ne(userTable.kind, "agent"),
              ),
            )
        : [];
      const userIds = await reachable(
        humans.map((user) => user.id),
        task.projectId,
      );
      if (userIds.length === 0) return "unchanged";
      const message = action.message
        ? fill(ctx, action.message, false, now)
        : null;
      await writeTaskNotifications({
        userIds,
        type: "automation_notice",
        taskId: task.id,
        workspaceId: task.workspaceId,
        actorId: null,
        title: `Automation: ${ctx.ruleName}`,
        content: message ?? task.title,
        eventData: {
          taskTitle: task.title,
          taskKey: `${task.projectSlug.toUpperCase()}-${task.number ?? 0}`,
          projectId: task.projectId,
          workspaceId: task.workspaceId,
          ruleName: ctx.ruleName,
          ...(message ? { message } : {}),
        },
      });
      return "applied";
    }
  }
}

function errorCode(error: unknown): string {
  if (error instanceof ActionError) return error.message;
  const status = (error as { status?: number })?.status;
  const message = error instanceof Error ? error.message : String(error);
  return (status ? `${status}: ${message}` : message).slice(0, 200);
}

/** Runs the actions in order; one failing does not stop the next. */
export async function runActions(
  actions: readonly AutomationAction[],
  ctx: ActionContext,
  reload: () => Promise<LoadedTask | null>,
  now: Date = new Date(),
): Promise<ActionResult[]> {
  const results: ActionResult[] = [];
  let current = ctx;
  for (const action of actions) {
    try {
      if (action.type === "create_task") {
        const linkError = await createLinkedTask(action, current, now);
        results.push({
          type: action.type,
          status: "applied",
          ...(linkError ? { error: linkError } : {}),
        });
        continue;
      }
      const status = await apply(action, current, now);
      results.push({ type: action.type, status });
      if (status === "applied" && current.task) {
        const task = await reload();
        if (!task) break;
        current = {
          ...current,
          task: { ...task, change: current.task.change },
        };
      }
    } catch (error) {
      results.push({
        type: action.type,
        status: "failed",
        error: errorCode(error),
      });
    }
  }
  return results;
}
