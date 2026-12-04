import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inspectionAnswerTable,
  projectTable,
  taskTable,
  workspaceTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { canSeeProject } from "../project/visibility";
import { archivedTaskLanding } from "../task/archive";
import createTask from "../task/controllers/create-task";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { shiftDate } from "../utils/calendar-date";
import {
  resolveTimezone,
  startOfLocalDayUtc,
  todayInTimezone,
} from "../utils/zoned-date";
import {
  answerMap,
  type LoadedRun,
  loadAnswers,
  loadRun,
  runSections,
} from "./queries";
import { itemState } from "./scoring";
import type { InspectionAnswerValues, InspectionItem } from "./types";

/**
 * Whether the caller may create tasks in a project: "hidden" for a project
 * they can't see or outside the workspace (404), "forbidden" without
 * task:create there (403). Built per request in index.ts.
 */
export type TaskCreateProbe = (
  projectId: string,
) => Promise<"ok" | "hidden" | "forbidden">;

function clientUrl() {
  return (process.env.MARGAYA_CLIENT_URL || "http://localhost:5173").replace(
    /\/+$/,
    "",
  );
}

const escapeMarkdown = (text: string) =>
  text.replace(/([\\`*_[\]()#|<>])/g, "\\$1");

function recordedValue(item: InspectionItem, answer: InspectionAnswerValues) {
  if (item.kind !== "number" || answer.numberValue === null) return null;
  const unit = item.unit ? ` ${item.unit}` : "";
  const range =
    item.min !== null && item.max !== null
      ? ` (accepted ${item.min} to ${item.max}${unit})`
      : item.min !== null
        ? ` (accepted from ${item.min}${unit})`
        : item.max !== null
          ? ` (accepted up to ${item.max}${unit})`
          : "";
  return `${answer.numberValue}${unit}${range}`;
}

/** The follow-up's Markdown description: where it came from and evidence. */
export function followUpDescription(input: {
  item: InspectionItem;
  answer: InspectionAnswerValues;
  checklistName: string;
  location: string | null;
  sourceKey: string;
  sourceUrl: string;
  photoUrls: string[];
}) {
  const lines = [
    `Failed inspection item **${escapeMarkdown(input.item.label)}** in *${escapeMarkdown(input.checklistName)}* on [${input.sourceKey}](${input.sourceUrl}).`,
  ];
  const details: string[] = [];
  if (input.location) {
    details.push(`- Asset or location: ${escapeMarkdown(input.location)}`);
  }
  const value = recordedValue(input.item, input.answer);
  if (value) details.push(`- Recorded value: ${value}`);
  if (input.item.critical) details.push("- Critical item");
  if (input.answer.comment) {
    details.push(`- Comment: ${escapeMarkdown(input.answer.comment)}`);
  }
  if (details.length) lines.push("", ...details);
  if (input.photoUrls.length) {
    lines.push("", ...input.photoUrls.map((url) => `![Photo](${url})`));
  }
  return lines.join("\n");
}

async function sourceTask(run: LoadedRun["run"]) {
  const [row] = await db
    .select({
      number: taskTable.number,
      slug: projectTable.slug,
      workspaceId: projectTable.workspaceId,
      timezone: workspaceTable.timezone,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .innerJoin(workspaceTable, eq(workspaceTable.id, projectTable.workspaceId))
    .where(eq(taskTable.id, run.taskId))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: "Task not found" });
  return row;
}

async function targetProject(
  projectId: string,
  workspaceId: string,
  probe: TaskCreateProbe,
) {
  const [project] = await db
    .select({
      id: projectTable.id,
      workspaceId: projectTable.workspaceId,
      archivedAt: projectTable.archivedAt,
      deletedAt: projectTable.deletedAt,
    })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .limit(1);
  if (!project || project.workspaceId !== workspaceId || project.deletedAt) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  const answer = await probe(projectId);
  if (answer === "hidden") {
    throw new HTTPException(404, { message: "Project not found" });
  }
  if (answer === "forbidden") {
    throw new HTTPException(403, {
      message: "Missing task:create permission in the follow-up project",
    });
  }
  if (project.archivedAt) {
    throw new HTTPException(400, {
      message: "The follow-up project is archived",
    });
  }
  return project;
}

/**
 * Opens a follow-up task for a failed item of an in-progress or completed
 * run, and links it to the item. 409 when the item already has a live one
 * or follow-ups are off for the checklist.
 */
export async function createFollowUp({
  runId,
  itemId,
  userId,
  projectId,
  probe,
  apiBaseUrl,
}: {
  runId: string;
  itemId: string;
  userId: string;
  projectId?: string;
  probe: TaskCreateProbe;
  apiBaseUrl: string;
}) {
  const { run, checklist } = await loadRun(runId);
  if (run.status === "pending") {
    throw new HTTPException(409, { message: "The inspection has not started" });
  }
  if (checklist.followUpMode === "off") {
    throw new HTTPException(409, {
      message: "Follow-up tasks are turned off for this checklist",
    });
  }
  const { sections } = await runSections(run);
  const item = sections
    .flatMap((section) => section.items)
    .find((entry) => entry.id === itemId);
  if (!item) throw new HTTPException(404, { message: "Item not found" });

  const rows = await loadAnswers(runId);
  const answer = answerMap(rows).get(itemId);
  if (!answer || itemState(item, answer) !== "fail") {
    throw new HTTPException(400, {
      message: "Only a failed item can open a follow-up task",
    });
  }
  const existing = rows.find((row) => row.itemId === itemId)?.followUpTaskId;
  if (existing) {
    const [live] = await db
      .select({ id: taskTable.id })
      .from(taskTable)
      .where(and(eq(taskTable.id, existing), isNull(taskTable.deletedAt)))
      .limit(1);
    if (live) {
      throw new HTTPException(409, {
        message: "This item already has a follow-up task",
      });
    }
  }

  const source = await sourceTask(run);
  const target = await targetProject(
    projectId ?? checklist.followUpProjectId ?? run.projectId,
    source.workspaceId,
    probe,
  );

  let assigneeIds: string[] = [];
  const assignee = checklist.followUpAssigneeId;
  if (
    assignee &&
    (await filterAssignableUsers([assignee], source.workspaceId)).has(
      assignee,
    ) &&
    (await canSeeProject(assignee, target.id))
  ) {
    assigneeIds = [assignee];
  }

  const tz = resolveTimezone(source.timezone);
  const dueDate =
    checklist.followUpDueDays === null
      ? undefined
      : startOfLocalDayUtc(
          shiftDate(todayInTimezone(tz), checklist.followUpDueDays),
          tz,
        );
  const sourceKey = formatTaskKey(source.slug, source.number);
  const landing = await archivedTaskLanding(db, target.id, "entry");
  const task = await createTask({
    projectId: target.id,
    currentUserId: userId,
    title: `${item.label} (${checklist.name})`.slice(0, 200),
    status: landing.status,
    assigneeIds,
    priority: item.critical ? "urgent" : "high",
    ...(dueDate ? { dueDate } : {}),
    description: followUpDescription({
      item,
      answer,
      checklistName: checklist.name,
      location: run.location,
      sourceKey,
      sourceUrl: `${clientUrl()}/dashboard/workspace/${source.workspaceId}/project/${run.projectId}/task/${run.taskId}`,
      photoUrls: answer.photoIds.map((id) => `${apiBaseUrl}/asset/${id}`),
    }),
  });

  await db
    .update(inspectionAnswerTable)
    .set({ followUpTaskId: task.id })
    .where(
      and(
        eq(inspectionAnswerTable.runId, runId),
        eq(inspectionAnswerTable.itemId, itemId),
      ),
    );

  await publishEvent("inspection.follow_up_created", {
    projectId: run.projectId,
    taskId: run.taskId,
    runId,
    itemId,
    followUpTaskId: task.id,
    followUpProjectId: target.id,
    userId,
  });

  const [project] = await db
    .select({ slug: projectTable.slug })
    .from(projectTable)
    .where(eq(projectTable.id, target.id))
    .limit(1);
  return {
    itemId,
    task: {
      id: task.id,
      key: formatTaskKey(project?.slug ?? "", task.number),
      title: task.title,
      projectId: target.id,
    },
  };
}
