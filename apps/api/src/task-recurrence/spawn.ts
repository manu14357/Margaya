import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import db from "../database";
import {
  columnTable,
  labelTable,
  projectTable,
  taskRecurrenceTable,
  taskRelationTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import { assertTaskEstimatePoint } from "../estimate/assert-task-estimate";
import { shareProjectEstimates } from "../estimate/write";
import { eventContext, publishEvent } from "../events";
import { carryInspectionsToNextInstance } from "../inspection/recurrence";
import { archivedTaskLanding, type StatusLanding } from "../task/archive";
import type { Transaction } from "../task/assignee-writes";
import { assigneesOfTask } from "../task/assignees";
import {
  insertTaskInTransaction,
  type PreparedTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import { isTaskClosed, taskColumnJoin, taskGroupOf } from "../task/scope";
import { insertTaskActivity } from "../task-activity/insert-activity";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { publishRelationEvent } from "../task-relation/events";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { daySpan } from "../utils/calendar-date";
import { resolveTimezone, todayInTimezone } from "../utils/zoned-date";
import {
  completionOccurrence,
  nextScheduledRun,
  type Occurrence,
  scheduledOccurrence,
  scheduledTarget,
  shiftInstantByDays,
  withinLimits,
} from "./rule";
import { patternOf } from "./rules";

// Creating the next instance of a repeating task. Everything happens in one
// transaction under the rule's row lock, and the rule moves to the new task
// in that transaction: a second completion event, a retried job tick or a
// second API instance finds the rule gone from the source task and creates
// nothing (idempotent). Sub-tasks copied for the next instance are created
// in the same transaction, so they follow the same guarantee.

/** Sub-tasks copied per instance; more would hold the rule's lock too long. */
export const MAX_RESET_SUBTASKS = 100;

export type SpawnReason = "completion" | "schedule";

type SpawnInput = {
  ruleId: string;
  /** The task the caller saw holding the rule. */
  sourceTaskId: string;
  reason: SpawnReason;
  /** Who completed the task; null for the scheduler. */
  actorId: string | null;
  /**
   * For "completion": a closed task (cancelled group) also ends its
   * occurrence. The auto-close automation sets it; a person cancelling a
   * task by hand still stops the series.
   */
  acceptClosed?: boolean;
  now?: Date;
};

/** Labels the source carries, minus workspace labels being deleted. */
async function sourceLabels(
  tx: Transaction,
  taskId: string,
  workspaceId: string,
) {
  const [labels, deleting] = await Promise.all([
    tx
      .select({ name: labelTable.name, color: labelTable.color })
      .from(labelTable)
      .where(eq(labelTable.taskId, taskId))
      .orderBy(asc(labelTable.createdAt), asc(labelTable.id)),
    tx
      .select({ name: labelTable.name })
      .from(labelTable)
      .where(
        and(
          eq(labelTable.workspaceId, workspaceId),
          isNull(labelTable.taskId),
          isNotNull(labelTable.deletionStartedAt),
        ),
      ),
  ]);
  const gone = new Set(deleting.map((label) => label.name));
  const seen = new Set<string>();
  return labels.filter((label) => {
    if (gone.has(label.name) || seen.has(label.name)) return false;
    seen.add(label.name);
    return true;
  });
}

/** The estimate the copy may keep: a point of the active system, or none. */
async function keptEstimate(
  tx: Transaction,
  projectId: string,
  pointId: string | null,
  estimatesEnabled: boolean,
): Promise<string | null> {
  if (!pointId || !estimatesEnabled) return null;
  await shareProjectEstimates(tx, projectId);
  try {
    await assertTaskEstimatePoint(projectId, pointId, tx);
    return pointId;
  } catch {
    return null;
  }
}

/** The fields a copy takes from the task it repeats. */
type CopySource = {
  id: string;
  title: string;
  description: string | null;
  priority: string;
  startDate: Date | null;
  dueDate: Date | null;
  isMilestone: boolean;
  estimatePointId: string | null;
};

type CopyContext = {
  projectId: string;
  workspaceId: string;
  actorId: string | null;
  landing: StatusLanding;
  /** Whole days every date moves by. */
  shift: number;
  tz: string;
  estimatesEnabled: boolean;
};

/**
 * Inserts an open copy of `source` in the entry column, with its dates
 * moved, its labels, and the assignees still in the workspace.
 */
async function insertCopy(
  tx: Transaction,
  source: CopySource,
  { projectId, workspaceId, actorId, landing, shift, tz, ...rest }: CopyContext,
) {
  const assigneeIds = await assigneesOfTask(source.id, tx);
  const assignable = await filterAssignableUsers(assigneeIds, workspaceId, tx);
  const prepared: PreparedTaskCreate = {
    projectId,
    currentUserId: actorId ?? "",
    title: source.title,
    description: source.description ?? "",
    status: landing.status,
    column: landing.columnId
      ? { id: landing.columnId, group: landing.group }
      : undefined,
    archived: false,
    priority: source.priority,
    startDate: source.startDate
      ? shiftInstantByDays(source.startDate, shift, tz)
      : null,
    dueDate: source.dueDate
      ? shiftInstantByDays(source.dueDate, shift, tz)
      : null,
    assigneeIds: assigneeIds.filter((id) => assignable.has(id)),
    assigneeName: undefined,
    customFields: [],
    isMilestone: source.isMilestone,
    estimatePointId: await keptEstimate(
      tx,
      projectId,
      source.estimatePointId,
      rest.estimatesEnabled,
    ),
  };
  const task = await insertTaskInTransaction(tx, prepared);

  const labels = await sourceLabels(tx, source.id, workspaceId);
  if (labels.length > 0) {
    await tx
      .insert(labelTable)
      .values(
        labels.map((label) => ({
          name: label.name,
          color: label.color,
          taskId: task.id,
          workspaceId,
        })),
      )
      .onConflictDoNothing({ target: [labelTable.taskId, labelTable.name] });
  }
  return { task, prepared };
}

/**
 * The source's own sub-tasks to copy, oldest link first: live tasks of the
 * same project. A sub-task that repeats on its own makes its own next
 * instance, so it is left out.
 */
async function subtasksToCopy(
  tx: Transaction,
  source: { id: string; projectId: string },
): Promise<CopySource[]> {
  return tx
    .select({
      id: taskTable.id,
      title: taskTable.title,
      description: taskTable.description,
      priority: taskTable.priority,
      startDate: taskTable.startDate,
      dueDate: taskTable.dueDate,
      isMilestone: taskTable.isMilestone,
      estimatePointId: taskTable.estimatePointId,
    })
    .from(taskRelationTable)
    .innerJoin(taskTable, eq(taskTable.id, taskRelationTable.targetTaskId))
    .leftJoin(taskRecurrenceTable, eq(taskRecurrenceTable.taskId, taskTable.id))
    .where(
      and(
        eq(taskRelationTable.sourceTaskId, source.id),
        eq(taskRelationTable.relationType, "subtask"),
        eq(taskTable.projectId, source.projectId),
        isNull(taskTable.deletedAt),
        isNull(taskRecurrenceTable.id),
      ),
    )
    .orderBy(asc(taskRelationTable.createdAt), asc(taskRelationTable.id))
    .limit(MAX_RESET_SUBTASKS);
}

/**
 * Creates the next instance when the rule still sits on `sourceTaskId` and
 * the reason still holds (the task is completed, or the scheduled date has
 * come in the workspace's time zone). Null when there is nothing to do.
 */
export async function spawnNextInstance({
  ruleId,
  sourceTaskId,
  reason,
  actorId,
  acceptClosed = false,
  now = new Date(),
}: SpawnInput) {
  const spawned = await db.transaction(async (tx) => {
    const [rule] = await tx
      .select()
      .from(taskRecurrenceTable)
      .where(eq(taskRecurrenceTable.id, ruleId))
      .for("update");
    if (!rule || rule.taskId !== sourceTaskId || rule.trigger !== reason) {
      return null;
    }

    const [source] = await tx
      .select({
        id: taskTable.id,
        projectId: taskTable.projectId,
        number: taskTable.number,
        title: taskTable.title,
        description: taskTable.description,
        priority: taskTable.priority,
        startDate: taskTable.startDate,
        dueDate: taskTable.dueDate,
        isMilestone: taskTable.isMilestone,
        estimatePointId: taskTable.estimatePointId,
        status: taskTable.status,
        columnGroup: columnTable.group,
        completedAt: taskTable.completedAt,
        deletedAt: taskTable.deletedAt,
        slug: projectTable.slug,
        estimatesEnabled: projectTable.estimatesEnabled,
        projectArchivedAt: projectTable.archivedAt,
        projectDeletedAt: projectTable.deletedAt,
        workspaceId: projectTable.workspaceId,
        timezone: workspaceTable.timezone,
        workingDays: workspaceTable.workingDays,
        holidays: workspaceTable.holidays,
      })
      .from(taskTable)
      .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
      .innerJoin(
        workspaceTable,
        eq(workspaceTable.id, projectTable.workspaceId),
      )
      .leftJoin(columnTable, taskColumnJoin)
      .where(eq(taskTable.id, sourceTaskId))
      .limit(1);
    // A trashed task or project pauses the series until it is restored.
    if (
      !source ||
      source.deletedAt ||
      source.projectDeletedAt ||
      source.projectArchivedAt
    ) {
      return null;
    }

    const tz = resolveTimezone(source.timezone);
    const today = todayInTimezone(tz, now);
    const pattern = patternOf(rule);
    const calendar = {
      workingDays: source.workingDays,
      holidays: source.holidays,
    };

    let target: Occurrence | null;
    if (reason === "completion") {
      const closed =
        acceptClosed &&
        isTaskClosed(
          taskGroupOf(
            source.status,
            source.columnGroup ? { group: source.columnGroup } : null,
          ),
        );
      if (!source.completedAt && !closed) return null;
      target = completionOccurrence(pattern, today, calendar);
    } else {
      if (!rule.nextRunDate || rule.nextRunDate > today) return null;
      const due = scheduledOccurrence(pattern, calendar);
      if (due && due.landsOn > today) {
        // The workspace's calendar changed since the run date was stored.
        await tx
          .update(taskRecurrenceTable)
          .set({ nextRunDate: due.landsOn })
          .where(eq(taskRecurrenceTable.id, rule.id));
        return null;
      }
      target = due && scheduledTarget(pattern, due, today, calendar);
      if (target && !withinLimits(pattern, target.landsOn)) target = null;
    }
    if (!target) {
      // The series has ended; the schedule stops looking at it.
      if (rule.nextRunDate) {
        await tx
          .update(taskRecurrenceTable)
          .set({ nextRunDate: null })
          .where(eq(taskRecurrenceTable.id, rule.id));
      }
      return null;
    }

    const movedDays = daySpan(target.date, target.landsOn);
    const copy: CopyContext = {
      projectId: source.projectId,
      workspaceId: source.workspaceId,
      actorId,
      landing: await archivedTaskLanding(tx, source.projectId, "entry"),
      // From the day this instance sits on to the day the next one lands on.
      shift: daySpan(rule.anchorDate, target.date) + movedDays - rule.movedDays,
      tz,
      estimatesEnabled: source.estimatesEnabled,
    };
    const { task, prepared } = await insertCopy(tx, source, copy);
    await carryInspectionsToNextInstance(tx, source.id, task, actorId);

    const subtasks = [];
    if (rule.resetSubtasks) {
      for (const subtask of await subtasksToCopy(tx, source)) {
        const created = await insertCopy(tx, subtask, copy);
        await carryInspectionsToNextInstance(
          tx,
          subtask.id,
          created.task,
          actorId,
        );
        const [relation] = await tx
          .insert(taskRelationTable)
          .values({
            sourceTaskId: task.id,
            targetTaskId: created.task.id,
            relationType: "subtask",
          })
          .returning();
        subtasks.push({ ...created, relation });
      }
    }

    const moved = {
      ...pattern,
      anchorDate: target.date,
      movedDays,
      occurrenceCount: rule.occurrenceCount + 1,
    };
    await tx
      .update(taskRecurrenceTable)
      .set({
        taskId: task.id,
        anchorDate: target.date,
        movedDays,
        occurrenceCount: moved.occurrenceCount,
        nextRunDate:
          rule.trigger === "schedule"
            ? nextScheduledRun(moved, calendar)
            : null,
      })
      .where(eq(taskRecurrenceTable.id, rule.id));

    const date = target.landsOn;
    const sourceKey = formatTaskKey(source.slug, source.number);
    const taskKey = formatTaskKey(source.slug, task.number);
    await insertTaskActivity(
      {
        taskId: task.id,
        type: "recurred_from",
        userId: actorId,
        eventData: {
          sourceTaskId: source.id,
          sourceTaskKey: sourceKey,
          sourceTaskTitle: source.title,
          projectId: source.projectId,
          date,
          reason,
        },
      },
      tx,
    );
    await insertTaskActivity(
      {
        taskId: source.id,
        type: "recurred_to",
        userId: actorId,
        eventData: {
          nextTaskId: task.id,
          nextTaskKey: taskKey,
          nextTaskTitle: task.title,
          projectId: source.projectId,
          date,
          reason,
        },
      },
      tx,
    );

    return { task, prepared, source, subtasks, key: taskKey, date };
  });

  if (!spawned) return null;
  const { task, prepared, source, subtasks } = spawned;
  // Outside the request's event context: the person who completed the task
  // did not create the next one, so their own board gets the hint too.
  await eventContext.exit(async () => {
    await publishTaskCreated(task, prepared, { source: "recurrence" });
    for (const subtask of subtasks) {
      await publishTaskCreated(subtask.task, subtask.prepared, {
        source: "recurrence",
      });
      if (subtask.relation) {
        await publishRelationEvent("task-relation.created", {
          relation: subtask.relation,
          userId: actorId ?? "",
          origin: "copy",
        });
      }
    }
    // The source's card loses its repeat icon.
    await publishEvent("task.recurrence_changed", {
      taskId: source.id,
      projectId: source.projectId,
      userId: actorId,
      action: "moved",
      nextTaskId: task.id,
    });
  });
  return {
    task: { ...task, assigneeIds: prepared.assigneeIds },
    key: spawned.key,
    date: spawned.date,
  };
}
