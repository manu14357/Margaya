import { and, eq } from "drizzle-orm";
import {
  memberStatements,
  principalProjectAllows,
  satisfies,
} from "../ai-agent/rights";
import { getAppRecordType } from "../app-record/registry";
import { mayCreateTasksIn } from "../automation-rule/actions";
import { AUTOMATION_ACTOR } from "../automation-rule/context";
import { loadColumns } from "../automation-rule/facts";
import db from "../database";
import {
  projectTable,
  taskAssigneeTable,
  taskTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";
import createNotification from "../notification/controllers/create-notification";
import { writeTaskNotifications } from "../notification/recipients";
import { canSeeProject } from "../project/visibility";
import { linkRecordToTask } from "../record-link/service";
import createTask from "../task/controllers/create-task";
import { updateTaskAssigneesController } from "../task/controllers/update-task-assignees";
import updateTaskDueDate from "../task/controllers/update-task-due-date";
import updateTaskPriority from "../task/controllers/update-task-priority";
import updateTaskStatus from "../task/controllers/update-task-status";
import { splitRoles } from "../utils/role-ceiling";
import { startOfLocalDayUtc, todayInTimezone } from "../utils/zoned-date";
import { OutboundError, postToChat, queueRuleWebhook } from "./outbound";
import type { LoadedRecord } from "./triggers";
import { humansWhoSee } from "./visibility";
import { fillTemplate, type WorkspaceAction } from "./vocabulary";

// What a workspace rule does. Every change goes through the controller a
// person's change would use, as the system actor "Automation", so history,
// events, realtime, notifications and integrations behave as for a person.
// Rights are the rule owner's (whoever last saved it), checked on every run.

export type ActionStatus = "applied" | "unchanged" | "failed";
export type ActionResult = {
  type: WorkspaceAction["type"];
  status: ActionStatus;
  error?: string;
};

export type ActionContext = {
  record: LoadedRecord;
  ruleId: string;
  ruleName: string;
  ownerId: string;
  /** The workspace's time zone, for "today" and due dates. */
  timezone: string;
};

/** At most this many people a notify reaches through workspace roles. */
export const MAX_ROLE_RECIPIENTS = 50;

export class ActionError extends Error {}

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

/** The values rule texts may use. Plain text: the web escapes on show. */
export function templateValues(ctx: ActionContext, now: Date) {
  return {
    "record.number": ctx.record.number ?? "",
    "record.title": ctx.record.title,
    "rule.name": ctx.ruleName,
    today: todayInTimezone(ctx.timezone, now),
  };
}

function fill(ctx: ActionContext, text: string, now: Date): string {
  return fillTemplate(text, templateValues(ctx, now));
}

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

/** A live project of the record's workspace, or null. */
async function liveProject(workspaceId: string, projectId: string) {
  const [row] = await db
    .select({
      id: projectTable.id,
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
    return null;
  }
  return row;
}

async function createRecordTask(
  action: Extract<WorkspaceAction, { type: "create_task" }>,
  ctx: ActionContext,
  now: Date,
): Promise<string | undefined> {
  const { workspaceId, recordType, recordId } = ctx.record.hit;
  const project = await liveProject(workspaceId, action.projectId);
  if (!project) throw new ActionError("PROJECT_NOT_FOUND");
  if (!(await mayCreateTasksIn(workspaceId, ctx.ownerId, project.id))) {
    throw new ActionError("NOT_ALLOWED");
  }
  const column = (await loadColumns(project.id)).find(
    (entry) => entry.group !== "triage" && !entry.isFinal,
  );
  if (!column) throw new ActionError("COLUMN_NOT_FOUND");
  const dueDate =
    action.dueInDays === undefined
      ? undefined
      : startOfLocalDayUtc(
          addDays(todayInTimezone(ctx.timezone, now), action.dueInDays),
          ctx.timezone,
        );
  const created = await createTask({
    projectId: project.id,
    currentUserId: AUTOMATION_ACTOR,
    title: fill(ctx, action.title, now).trim().slice(0, 200) || ctx.ruleName,
    status: column.slug,
    assigneeIds: [],
    ...(action.description
      ? { description: fill(ctx, action.description, now) }
      : {}),
    ...(action.priority ? { priority: action.priority } : {}),
    ...(dueDate ? { dueDate } : {}),
  });

  // Only record types the platform knows show linked tasks.
  if (action.linkRecord === false || !getAppRecordType(recordType)) {
    return undefined;
  }
  try {
    const { linked } = await db.transaction((tx) =>
      linkRecordToTask(tx, {
        workspaceId,
        recordType,
        recordId,
        taskId: created.id,
        userId: null,
        role: "created_from",
      }),
    );
    if (linked) {
      await publishEvent("record.task_linked", {
        workspaceId,
        recordType,
        recordId,
        taskId: created.id,
        projectId: project.id,
        userId: null,
      });
    }
  } catch {
    // For example a record that already links the most tasks.
    return "LINK_FAILED";
  }
  return undefined;
}

async function notify(
  action: Extract<WorkspaceAction, { type: "notify" }>,
  ctx: ActionContext,
  now: Date,
): Promise<ActionStatus> {
  const { workspaceId } = ctx.record.hit;
  const candidates = [
    ...(action.userIds ?? []),
    ...(await membersWithRoles(workspaceId, action.workspaceRoles ?? [])),
  ];
  const userIds = await humansWhoSee(candidates, ctx.record);
  if (userIds.length === 0) return "unchanged";
  const label = [ctx.record.number, ctx.record.title].filter(Boolean).join(" ");
  const message = action.message ? fill(ctx, action.message, now) : null;
  const eventData = {
    workspaceId,
    ruleName: ctx.ruleName,
    recordType: ctx.record.hit.recordType,
    recordId: ctx.record.hit.recordId,
    ...(ctx.record.path ? { recordPath: ctx.record.path } : {}),
    // The default text reads "<key> <title>": the record's.
    taskKey: ctx.record.number ?? "",
    taskTitle: ctx.record.title,
    ...(message ? { message } : {}),
  };
  const task = ctx.record.task;
  if (task) {
    await writeTaskNotifications({
      userIds,
      type: "automation_notice",
      taskId: task.id,
      workspaceId,
      actorId: null,
      title: `Automation: ${ctx.ruleName}`,
      content: message ?? label,
      eventData: { ...eventData, projectId: task.projectId },
    });
    return "applied";
  }
  for (const userId of userIds) {
    await createNotification({
      userId,
      type: "automation_notice",
      title: `Automation: ${ctx.ruleName}`,
      content: message ?? label,
      eventData: { ...eventData, message: message ?? label },
      resourceId: workspaceId,
      resourceType: "workspace",
      actorId: null,
    });
  }
  return "applied";
}

async function taskAssigneeIds(taskId: string): Promise<string[]> {
  const rows = await db
    .select({ userId: taskAssigneeTable.userId })
    .from(taskAssigneeTable)
    .where(eq(taskAssigneeTable.taskId, taskId));
  return rows.map((row) => row.userId);
}

/** A task right by itself: changing a field, or its people. */
type TaskRight = "update" | "assign";

/**
 * A set_task_* action needs the record's task and task:update there;
 * assign_task needs task:assign, like assigning by hand.
 */
async function recordTask(ctx: ActionContext, right: TaskRight = "update") {
  const task = ctx.record.task;
  if (!task) throw new ActionError("NO_TASK");
  const { workspaceId } = ctx.record.hit;
  const rights = await memberStatements(workspaceId, ctx.ownerId);
  const allowed =
    rights !== null &&
    satisfies(rights, { task: [right] }) &&
    (await principalProjectAllows(workspaceId, ctx.ownerId, task.projectId, {
      task: [right],
    }));
  if (!allowed) throw new ActionError("NOT_ALLOWED");
  const [row] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      status: taskTable.status,
      priority: taskTable.priority,
      dueDate: taskTable.dueDate,
    })
    .from(taskTable)
    .where(
      and(eq(taskTable.id, task.id), eq(taskTable.projectId, task.projectId)),
    )
    .limit(1);
  if (!row) throw new ActionError("NO_TASK");
  return row;
}

async function apply(
  action: WorkspaceAction,
  ctx: ActionContext,
  now: Date,
): Promise<ActionResult> {
  switch (action.type) {
    case "create_task": {
      const linkError = await createRecordTask(action, ctx, now);
      return {
        type: action.type,
        status: "applied",
        ...(linkError ? { error: linkError } : {}),
      };
    }
    case "notify":
      return { type: action.type, status: await notify(action, ctx, now) };
    case "post_to_chat": {
      const label = [ctx.record.number, ctx.record.title]
        .filter(Boolean)
        .join(" ");
      const text = action.message
        ? fill(ctx, action.message, now)
        : `${label} (${ctx.ruleName})`;
      await postToChat(ctx.record.hit.workspaceId, action.integrationId, text);
      return { type: action.type, status: "applied" };
    }
    case "send_webhook": {
      const { hit } = ctx.record;
      await queueRuleWebhook({
        workspaceId: hit.workspaceId,
        webhookId: action.webhookId,
        rule: { id: ctx.ruleId, name: ctx.ruleName },
        record: {
          type: hit.recordType,
          id: hit.recordId,
          number: ctx.record.number,
          title: ctx.record.title,
        },
        message: action.message ? fill(ctx, action.message, now) : null,
        now,
      });
      return { type: action.type, status: "applied" };
    }
    case "assign_task": {
      const task = await recordTask(ctx, "assign");
      const assigned = new Set(await taskAssigneeIds(task.id));
      const add: string[] = [];
      for (const userId of new Set(action.userIds)) {
        if (assigned.has(userId)) continue;
        if (await canSeeProject(userId, task.projectId)) add.push(userId);
      }
      if (add.length === 0) return { type: action.type, status: "unchanged" };
      await updateTaskAssigneesController({
        id: task.id,
        add,
        currentUserId: AUTOMATION_ACTOR,
      });
      return { type: action.type, status: "applied" };
    }
    case "set_task_priority": {
      const task = await recordTask(ctx);
      if (task.priority === action.priority) {
        return { type: action.type, status: "unchanged" };
      }
      await updateTaskPriority({
        id: task.id,
        priority: action.priority,
        currentUserId: AUTOMATION_ACTOR,
      });
      return { type: action.type, status: "applied" };
    }
    case "set_task_due_date": {
      const task = await recordTask(ctx);
      const day = addDays(
        todayInTimezone(ctx.timezone, now),
        action.offsetDays,
      );
      const dueDate = startOfLocalDayUtc(day, ctx.timezone);
      if (task.dueDate?.getTime() === dueDate.getTime()) {
        return { type: action.type, status: "unchanged" };
      }
      await updateTaskDueDate({
        id: task.id,
        dueDate,
        currentUserId: AUTOMATION_ACTOR,
      });
      return { type: action.type, status: "applied" };
    }
    case "set_task_status": {
      const task = await recordTask(ctx);
      const wanted = action.columnName.trim().toLowerCase();
      const column = (await loadColumns(task.projectId)).find(
        (entry) => entry.name.trim().toLowerCase() === wanted,
      );
      if (!column || column.group === "triage") {
        throw new ActionError("COLUMN_NOT_FOUND");
      }
      if (task.status === column.slug) {
        return { type: action.type, status: "unchanged" };
      }
      await updateTaskStatus({
        id: task.id,
        status: column.slug,
        currentUserId: AUTOMATION_ACTOR,
      });
      return { type: action.type, status: "applied" };
    }
  }
}

/**
 * A fixed code for the run log: raw error text could carry names or values
 * of records the people reading the log may not see.
 */
export function errorCode(error: unknown): string {
  if (error instanceof ActionError || error instanceof OutboundError) {
    return error.message;
  }
  const status = (error as { status?: number })?.status;
  if (status === 403) return "NOT_ALLOWED";
  if (status === 404) return "NOT_FOUND";
  if (status === 400 || status === 409 || status === 422) return "REJECTED";
  return "INTERNAL_ERROR";
}

/** Runs the actions in order; one failing does not stop the next. */
export async function runWorkspaceActions(
  actions: readonly WorkspaceAction[],
  ctx: ActionContext,
  now: Date = new Date(),
): Promise<ActionResult[]> {
  const results: ActionResult[] = [];
  for (const action of actions) {
    try {
      results.push(await apply(action, ctx, now));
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
