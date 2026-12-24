import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  projectTable,
  suggestionTable,
  taskTable,
  userTable,
} from "../database/schema";
import { eventContext, publishEvent } from "../events";
import { notifySystem } from "../notification/system";
import { publishPeopleChange } from "../people/platform";
import { withUnreadTasks } from "../project/visibility";
import { cleanNotes, requiredLine } from "../supplier/clean";
import { archivedTaskLanding } from "../task/archive";
import createTask from "../task/controllers/create-task";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { memberIdsWith } from "../utils/member-ids-with";
import {
  MAX_ANSWER,
  MAX_BODY,
  MAX_OPEN_PER_PERSON,
  MAX_TITLE,
  SUGGESTION_ANSWERED_NOTICE,
  SUGGESTION_EVENTS,
  SUGGESTION_NOT_FOUND,
  SUGGESTION_RECEIVED_NOTICE,
} from "./types";

// The suggestion box. Anyone with suggestion:create sends an idea; the
// author sees their own with the answer (suggestion:read); reviewers
// (suggestion:manage) answer, close, reopen, or turn one into a task.
//
// An anonymous idea keeps its author only so the author finds it among
// their own. That id never leaves this file towards anyone else: not to
// reviewers, not in an event, a hint, a notice, a task or the audit log.

type Caller = { workspaceId: string; userId: string };
export type SuggestionScope = "mine" | "all";

const answerer = alias(userTable, "suggestion_answerer");

const columns = {
  id: suggestionTable.id,
  title: suggestionTable.title,
  body: suggestionTable.body,
  anonymous: suggestionTable.anonymous,
  createdBy: suggestionTable.createdBy,
  authorName: userTable.name,
  authorImage: userTable.image,
  status: suggestionTable.status,
  answer: suggestionTable.answer,
  answeredById: answerer.id,
  answeredByName: answerer.name,
  answeredByImage: answerer.image,
  answeredAt: suggestionTable.answeredAt,
  closedAt: suggestionTable.closedAt,
  taskId: taskTable.id,
  taskTitle: taskTable.title,
  taskNumber: taskTable.number,
  taskDeletedAt: taskTable.deletedAt,
  projectId: projectTable.id,
  projectSlug: projectTable.slug,
  createdAt: suggestionTable.createdAt,
};

const select = () =>
  db
    .select(columns)
    .from(suggestionTable)
    .leftJoin(userTable, eq(userTable.id, suggestionTable.createdBy))
    .leftJoin(answerer, eq(answerer.id, suggestionTable.answeredBy))
    .leftJoin(taskTable, eq(taskTable.id, suggestionTable.taskId))
    .leftJoin(projectTable, eq(projectTable.id, taskTable.projectId));
type Row = Awaited<ReturnType<typeof select>>[number];

/**
 * Pure: who the caller may see as the author. Their own idea shows them;
 * an anonymous one shows nobody else.
 */
export function visibleAuthor(
  row: { anonymous: boolean; createdBy: string | null },
  viewerId: string,
): "self" | "shown" | "hidden" {
  if (row.createdBy && row.createdBy === viewerId) return "self";
  return row.anonymous ? "hidden" : "shown";
}

function shape(row: Row, viewerId: string, hidden: readonly string[]) {
  const who = visibleAuthor(row, viewerId);
  const taskSeen =
    row.taskId &&
    !row.taskDeletedAt &&
    row.projectId &&
    !hidden.includes(row.projectId);
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    anonymous: row.anonymous,
    mine: who === "self",
    author:
      who !== "hidden" && row.createdBy
        ? {
            id: row.createdBy,
            name: row.authorName ?? "",
            image: row.authorImage,
          }
        : null,
    status: row.status,
    answer: row.answer,
    answeredBy: row.answeredById
      ? {
          id: row.answeredById,
          name: row.answeredByName ?? "",
          image: row.answeredByImage,
        }
      : null,
    answeredAt: row.answeredAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
    task:
      taskSeen && row.taskId && row.projectId && row.projectSlug
        ? {
            id: row.taskId,
            title: row.taskTitle ?? "",
            key: formatTaskKey(row.projectSlug, row.taskNumber),
            projectId: row.projectId,
          }
        : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listSuggestions(
  caller: Caller,
  query: { scope: SuggestionScope; status?: "open" | "closed" },
  hidden: readonly string[],
) {
  const rows = await select()
    .where(
      and(
        eq(suggestionTable.workspaceId, caller.workspaceId),
        query.scope === "mine"
          ? eq(suggestionTable.createdBy, caller.userId)
          : undefined,
        query.status ? eq(suggestionTable.status, query.status) : undefined,
      ),
    )
    .orderBy(desc(suggestionTable.createdAt), desc(suggestionTable.id))
    .limit(500);
  const counts = await db
    .select({
      open: sql<number>`count(*) filter (where ${suggestionTable.status} = 'open')::int`,
      closed: sql<number>`count(*) filter (where ${suggestionTable.status} = 'closed')::int`,
    })
    .from(suggestionTable)
    .where(
      and(
        eq(suggestionTable.workspaceId, caller.workspaceId),
        query.scope === "mine"
          ? eq(suggestionTable.createdBy, caller.userId)
          : undefined,
      ),
    );
  const unread = await withUnreadTasks(hidden);
  return {
    suggestions: rows.map((row) => shape(row, caller.userId, unread)),
    counts: { open: counts[0]?.open ?? 0, closed: counts[0]?.closed ?? 0 },
  };
}

async function loadRow(workspaceId: string, suggestionId: string) {
  const [row] = await select()
    .where(
      and(
        eq(suggestionTable.id, suggestionId),
        eq(suggestionTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!row) throw new HTTPException(404, { message: SUGGESTION_NOT_FOUND });
  return row;
}

/** One idea: reviewers see any, everyone else only their own (else 404). */
export async function getSuggestion(
  caller: Caller,
  suggestionId: string,
  reviews: boolean,
  hidden: readonly string[],
) {
  const row = await loadRow(caller.workspaceId, suggestionId);
  if (!reviews && row.createdBy !== caller.userId) {
    throw new HTTPException(404, { message: SUGGESTION_NOT_FOUND });
  }
  return shape(row, caller.userId, await withUnreadTasks(hidden));
}

/**
 * After the commit: tells open screens; ids only, never who sent it. Outside
 * the request's event context, which would add the sender as the initiator.
 */
async function announce(
  workspaceId: string,
  event: (typeof SUGGESTION_EVENTS)[keyof typeof SUGGESTION_EVENTS],
  suggestionId: string,
  extra: Record<string, unknown> = {},
) {
  await eventContext.exit(async () => {
    await publishPeopleChange({
      workspaceId,
      recordType: "suggestion",
      recordId: suggestionId,
    });
    await publishEvent(event, { workspaceId, suggestionId, ...extra });
  });
}

export async function createSuggestion(
  caller: Caller,
  input: { title: string; body?: string | null; anonymous?: boolean },
) {
  const { workspaceId, userId } = caller;
  const title = requiredLine(input.title, "title", MAX_TITLE);
  const body = cleanNotes(input.body, "body", MAX_BODY);
  const anonymous = input.anonymous === true;
  const [{ count } = { count: 0 }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(suggestionTable)
    .where(
      and(
        eq(suggestionTable.workspaceId, workspaceId),
        eq(suggestionTable.createdBy, userId),
        eq(suggestionTable.status, "open"),
      ),
    );
  if (count >= MAX_OPEN_PER_PERSON) {
    throw new HTTPException(429, {
      message: `You have ${MAX_OPEN_PER_PERSON} open ideas. Wait for answers first.`,
    });
  }
  const [row] = await db
    .insert(suggestionTable)
    .values({ workspaceId, title, body, anonymous, createdBy: userId })
    .returning({ id: suggestionTable.id });
  if (!row) throw new Error("The idea was not saved");
  await announce(workspaceId, SUGGESTION_EVENTS.created, row.id, {
    anonymous,
    // The author only when they put their name to it.
    ...(anonymous ? {} : { userId }),
  });
  await eventContext.exit(() =>
    tellReviewers(workspaceId, row.id, title, anonymous ? null : userId),
  );
  return row.id;
}

async function tellReviewers(
  workspaceId: string,
  suggestionId: string,
  title: string,
  authorId: string | null,
) {
  const reviewers = await memberIdsWith(workspaceId, {
    suggestion: ["manage"],
  });
  for (const reviewer of reviewers) {
    if (reviewer === authorId) continue;
    await notifySystem({
      userId: reviewer,
      type: SUGGESTION_RECEIVED_NOTICE,
      title: "A new idea in the suggestion box",
      content: title,
      eventData: { workspaceId, suggestionId, title },
      resourceId: workspaceId,
      resourceType: "workspace",
      // Nobody for an anonymous idea.
      actorId: authorId,
    });
  }
}

/** The author hears what became of their idea; nobody else learns who. */
async function tellAuthor(
  row: Row,
  workspaceId: string,
  reviewerId: string,
  outcome: "answered" | "closed" | "task",
) {
  if (!row.createdBy || row.createdBy === reviewerId) return;
  await notifySystem({
    userId: row.createdBy,
    type: SUGGESTION_ANSWERED_NOTICE,
    title:
      outcome === "task"
        ? "Your idea became a task"
        : outcome === "closed"
          ? "Your idea was closed"
          : "Your idea has an answer",
    content: row.title,
    eventData: {
      workspaceId,
      suggestionId: row.id,
      title: row.title,
      outcome,
    },
    resourceId: workspaceId,
    resourceType: "workspace",
    actorId: reviewerId,
  });
}

export async function answerSuggestion(
  caller: Caller,
  suggestionId: string,
  input: { answer: string; close?: boolean },
) {
  const { workspaceId, userId } = caller;
  await loadRow(workspaceId, suggestionId);
  const answer = cleanNotes(input.answer, "answer", MAX_ANSWER);
  if (!answer) {
    throw new HTTPException(400, { message: "answer: required" });
  }
  const close = input.close === true;
  const now = new Date();
  await db
    .update(suggestionTable)
    .set({
      answer,
      answeredBy: userId,
      answeredAt: now,
      ...(close ? { status: "closed" as const, closedAt: now } : {}),
    })
    .where(eq(suggestionTable.id, suggestionId));
  await announce(workspaceId, SUGGESTION_EVENTS.answered, suggestionId, {
    userId,
    closed: close,
  });
  const row = await loadRow(workspaceId, suggestionId);
  await tellAuthor(row, workspaceId, userId, close ? "closed" : "answered");
}

export async function setSuggestionStatus(
  caller: Caller,
  suggestionId: string,
  status: "open" | "closed",
) {
  const { workspaceId, userId } = caller;
  const row = await loadRow(workspaceId, suggestionId);
  if (row.status === status) return;
  await db
    .update(suggestionTable)
    .set({ status, closedAt: status === "closed" ? new Date() : null })
    .where(eq(suggestionTable.id, suggestionId));
  await announce(
    workspaceId,
    status === "closed" ? SUGGESTION_EVENTS.closed : SUGGESTION_EVENTS.reopened,
    suggestionId,
    { userId },
  );
  if (status === "closed") await tellAuthor(row, workspaceId, userId, "closed");
}

/**
 * Turns an open idea into a task in a project the reviewer may create tasks
 * in (the route checks that), closes the idea and links the task. The task
 * names nobody: its creator is the reviewer.
 */
export async function convertSuggestion(
  caller: Caller,
  suggestionId: string,
  input: { projectId: string; title?: string | null },
) {
  const { workspaceId, userId } = caller;
  const row = await loadRow(workspaceId, suggestionId);
  if (row.taskId && !row.taskDeletedAt) {
    throw new HTTPException(409, {
      message: "This idea is a task already",
    });
  }
  const landing = await archivedTaskLanding(db, input.projectId, "entry");
  const title = requiredLine(input.title ?? row.title, "title", MAX_TITLE);
  const task = await createTask({
    projectId: input.projectId,
    currentUserId: userId,
    title,
    status: landing.status,
    description: [row.body ?? "", "_From the suggestion box._"]
      .filter(Boolean)
      .join("\n\n"),
  });
  const now = new Date();
  await db
    .update(suggestionTable)
    .set({ taskId: task.id, status: "closed", closedAt: now })
    .where(eq(suggestionTable.id, suggestionId));
  await announce(workspaceId, SUGGESTION_EVENTS.converted, suggestionId, {
    userId,
    taskId: task.id,
    projectId: input.projectId,
  });
  await tellAuthor(row, workspaceId, userId, "task");
  return task.id;
}

/** Only the author's own idea, while nobody has answered it yet. */
export async function withdrawSuggestion(caller: Caller, suggestionId: string) {
  const { workspaceId, userId } = caller;
  const row = await loadRow(workspaceId, suggestionId);
  if (row.createdBy !== userId) {
    throw new HTTPException(404, { message: SUGGESTION_NOT_FOUND });
  }
  if (row.answeredAt || row.taskId || row.status !== "open") {
    throw new HTTPException(409, {
      message: "A reviewer has handled this idea; it can't be withdrawn",
    });
  }
  const where: SQL | undefined = and(
    eq(suggestionTable.id, suggestionId),
    eq(suggestionTable.createdBy, userId),
  );
  await db.delete(suggestionTable).where(where);
  await announce(workspaceId, SUGGESTION_EVENTS.withdrawn, suggestionId);
}
