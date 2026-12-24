import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../database";
import { aiMemoryNoteTable, aiSkillTable } from "../database/schema";
import { canSeeProject } from "../project/visibility";
import { validateWorkspaceAccess } from "./validate-workspace-access";

type WorkspaceIdSource =
  | { type: "query"; key: string }
  | { type: "body"; key: string }
  | { type: "param"; key: string }
  | {
      type: "lookup";
      resource:
        | "project"
        | "task"
        | "label"
        | "timeEntry"
        | "activity"
        | "comment"
        | "column"
        | "workflowRule"
        | "customField"
        | "trashedTask"
        | "trashedProject"
        | "aiSkill"
        | "aiMemoryNote";
      idKey: string;
    }
  | {
      type: "lookupMany";
      resource: "task";
      idKey: string;
    };

type WorkspaceAccessMiddlewareConfig = {
  sources: WorkspaceIdSource[];
  // The 404 message for a looked-up id that matches no resource. Defaults to
  // the resource's own ("Task not found"), the same answer as a trashed or
  // hidden one, so an unknown id can't be told apart from them.
  notFoundMessage?: string;
};

async function readJsonObjectBody(
  c: Context,
): Promise<Record<string, unknown>> {
  const raw = (await c.req.json().catch(() => ({}))) || {};
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {};
  }
  return raw as Record<string, unknown>;
}

// Marks the resolvers, so the route inventory test can find workspace routes.
export const WORKSPACE_RESOLVER = Symbol.for("margaya.workspaceResolver");

export function workspaceAccessMiddleware(
  config: WorkspaceAccessMiddlewareConfig,
) {
  const resolver = async (c: Context, next: Next) => {
    const userId = c.get("userId");

    if (!userId) {
      throw new HTTPException(401, { message: "Unauthorized" });
    }

    let workspaceId: string | null = null;
    let unknownLookup: LookupResource | null = null;
    // Only resolved for project-limited API keys (validateWorkspaceAccess).
    const projectScoped = Boolean(c.get("apiKey")?.projectIds?.length);
    let projectId: string | null = null;
    // Every project a multi-task request touches.
    let projectIds: string[] = [];
    // The id found belongs to a task, or to something on one.
    let onTask = false;

    for (const source of config.sources) {
      if (source.type === "query") {
        workspaceId = c.req.query(source.key) || null;
      } else if (source.type === "body") {
        const body = await readJsonObjectBody(c);
        const bodyValue = body[source.key];
        workspaceId = typeof bodyValue === "string" ? bodyValue : null;
      } else if (source.type === "param") {
        workspaceId = c.req.param(source.key) || null;
      } else if (source.type === "lookup") {
        const body = await readJsonObjectBody(c);
        const bodyId = body[source.idKey];
        const idFromBody = typeof bodyId === "string" ? bodyId : null;
        // Only accept the id from the same place the handler will read it
        // (path param or JSON body). Accepting it from the query string let a
        // caller authorize against one resource (`?taskId=<mine>`) while the
        // handler acted on another (`{"taskId": "<someone else's>"}`).
        const id = c.req.param(source.idKey) || idFromBody;
        if (id) {
          const found = await lookupWorkspaceId(source.resource, id);
          // A trashed task or project (C7) reads as gone, and must not fall
          // through to a later source such as `?workspaceId=`.
          if (found.workspaceId === TRASHED) {
            throw new HTTPException(404, {
              message: NOT_FOUND_MESSAGE[source.resource],
            });
          }
          workspaceId = found.workspaceId;
          unknownLookup = workspaceId ? null : source.resource;
          // The project decides restricted access (project/visibility.ts)
          // and a project-limited key's scope.
          if (workspaceId) {
            projectId = found.projectId;
            onTask = TASK_LOOKUPS.has(source.resource);
          }
        }
      } else if (source.type === "lookupMany") {
        const body = await readJsonObjectBody(c);
        const ids = body[source.idKey];
        if (Array.isArray(ids)) {
          const taskIds = ids.filter(
            (id): id is string => typeof id === "string",
          );
          if (taskIds.length > 0) {
            const tasks = await db
              .select({
                workspaceId: schema.projectTable.workspaceId,
                projectId: schema.taskTable.projectId,
              })
              .from(schema.taskTable)
              .innerJoin(
                schema.projectTable,
                eq(schema.taskTable.projectId, schema.projectTable.id),
              )
              .where(
                and(
                  inArray(schema.taskTable.id, taskIds),
                  // Trashed tasks (C7) read as gone.
                  isNull(schema.taskTable.deletedAt),
                ),
              );
            const workspaceIds = [
              ...new Set(tasks.map((task) => task.workspaceId)),
            ];
            if (workspaceIds.length === 0) {
              throw new HTTPException(404, { message: "No tasks found" });
            }
            if (workspaceIds.length > 1) {
              throw new HTTPException(400, {
                message: "All tasks must belong to the same workspace",
              });
            }
            workspaceId = workspaceIds[0] ?? null;
            projectIds = [...new Set(tasks.map((task) => task.projectId))];
            onTask = true;
            if (projectScoped) {
              projectId = sharedTaskProject(projectIds, c);
            }
          }
        }
      }

      if (workspaceId) {
        break;
      }
    }

    if (!workspaceId && unknownLookup) {
      throw new HTTPException(404, {
        message: config.notFoundMessage ?? NOT_FOUND_MESSAGE[unknownLookup],
      });
    }

    if (!workspaceId) {
      throw new HTTPException(400, {
        message: "Workspace ID could not be determined",
      });
    }

    const apiKey = c.get("apiKey");
    const apiKeyId = apiKey?.id;

    await validateWorkspaceAccess(
      userId,
      workspaceId,
      apiKeyId,
      projectId,
      projectIds,
      onTask,
    );
    // Each task of a bulk request must be in a project the caller can see;
    // a hidden one reads as missing, like an unknown task.
    for (const id of projectIds) {
      if (id !== projectId && !(await canSeeProject(userId, id))) {
        throw new HTTPException(404, { message: "No tasks found" });
      }
    }

    c.set("workspaceId", workspaceId);
    if (projectId) c.set("projectId", projectId);
    if (projectIds.length > 0) c.set("projectIds", projectIds);

    return next();
  };
  return Object.assign(resolver, { [WORKSPACE_RESOLVER]: true });
}

/**
 * The one project several tasks share, for a project-limited key. Tasks
 * spread over several projects must all be inside the key: each is checked
 * here, and the first is returned for the final check.
 */
function sharedTaskProject(projectIds: string[], c: Context): string | null {
  const allowed = c.get("apiKey")?.projectIds ?? [];
  if (projectIds.some((id) => !allowed.includes(id))) {
    throw new HTTPException(404, { message: "No tasks found" });
  }
  return projectIds[0] ?? null;
}

// Lookup result for a resource that exists but is in the trash, or whose
// task or project is (C7).
const TRASHED = Symbol("trashed");

type LookupResource =
  | "project"
  | "task"
  | "label"
  | "timeEntry"
  | "activity"
  | "comment"
  | "column"
  | "workflowRule"
  | "customField"
  | "trashedTask"
  | "trashedProject"
  | "aiSkill"
  | "aiMemoryNote";

const TASK_LOOKUPS: ReadonlySet<LookupResource> = new Set([
  "task",
  "timeEntry",
  "activity",
  "comment",
  "trashedTask",
]);

const NOT_FOUND_MESSAGE: Record<LookupResource, string> = {
  project: "Project not found",
  task: "Task not found",
  label: "Label not found",
  timeEntry: "Time entry not found",
  activity: "Activity not found",
  comment: "Comment not found",
  column: "Column not found",
  workflowRule: "Workflow rule not found",
  customField: "Custom field not found",
  trashedTask: "Task not found in the trash",
  trashedProject: "Project not found in the trash",
  aiSkill: "Skill not found",
  aiMemoryNote: "Memory note not found",
};

/** A looked-up resource's workspace, and its project when it has one. */
type Lookup = {
  workspaceId: string | null | typeof TRASHED;
  projectId: string | null;
};

const NO_LOOKUP: Lookup = { workspaceId: null, projectId: null };

/** The workspace, or TRASHED when any of the given trash stamps is set. */
function liveWorkspace(
  row:
    | {
        workspaceId: string | null;
        projectId?: string | null;
        taskDeletedAt?: Date | null;
        projectDeletedAt?: Date | null;
      }
    | undefined,
): Lookup {
  if (!row?.workspaceId) return NO_LOOKUP;
  const projectId = row.projectId ?? null;
  if (row.taskDeletedAt || row.projectDeletedAt) {
    return { workspaceId: TRASHED, projectId };
  }
  return { workspaceId: row.workspaceId, projectId };
}

/** A trash-route lookup: only a trashed row counts. */
function trashedWorkspace(
  row:
    | { workspaceId: string; projectId: string; deletedAt: Date | null }
    | undefined,
): Lookup {
  return row?.deletedAt
    ? { workspaceId: row.workspaceId, projectId: row.projectId }
    : NO_LOOKUP;
}

async function lookupWorkspaceId(
  resource: LookupResource,
  id: string,
): Promise<Lookup> {
  try {
    switch (resource) {
      case "project": {
        const [project] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.projectTable)
          .where(eq(schema.projectTable.id, id))
          .limit(1);
        return liveWorkspace(project);
      }

      case "task": {
        const [task] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            taskDeletedAt: schema.taskTable.deletedAt,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.taskTable)
          .innerJoin(
            schema.projectTable,
            eq(schema.taskTable.projectId, schema.projectTable.id),
          )
          .where(eq(schema.taskTable.id, id))
          .limit(1);
        return liveWorkspace(task);
      }

      case "label": {
        const [label] = await db
          .select({
            workspaceId: schema.labelTable.workspaceId,
            projectId: schema.projectTable.id,
            taskId: schema.labelTable.taskId,
            taskWorkspaceId: schema.projectTable.workspaceId,
            taskDeletedAt: schema.taskTable.deletedAt,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.labelTable)
          .leftJoin(
            schema.taskTable,
            eq(schema.labelTable.taskId, schema.taskTable.id),
          )
          .leftJoin(
            schema.projectTable,
            eq(schema.taskTable.projectId, schema.projectTable.id),
          )
          .where(eq(schema.labelTable.id, id))
          .limit(1);
        // Older releases allowed inconsistent label/task references. Never use
        // such a row to authorize reads, mutations or external provider sync.
        if (label?.taskId && label.taskWorkspaceId !== label.workspaceId) {
          return NO_LOOKUP;
        }
        // A label on a trashed task reads as gone (C7). Workspace labels have
        // no task, so the stamps stay null.
        return liveWorkspace(label);
      }

      case "timeEntry": {
        const [timeEntry] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            taskDeletedAt: schema.taskTable.deletedAt,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.timeEntryTable)
          .innerJoin(
            schema.taskTable,
            eq(schema.timeEntryTable.taskId, schema.taskTable.id),
          )
          .innerJoin(
            schema.projectTable,
            eq(schema.taskTable.projectId, schema.projectTable.id),
          )
          .where(eq(schema.timeEntryTable.id, id))
          .limit(1);
        return liveWorkspace(timeEntry);
      }

      case "activity": {
        const [activity] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            taskDeletedAt: schema.taskTable.deletedAt,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.activityTable)
          .innerJoin(
            schema.taskTable,
            eq(schema.activityTable.taskId, schema.taskTable.id),
          )
          .innerJoin(
            schema.projectTable,
            eq(schema.taskTable.projectId, schema.projectTable.id),
          )
          .where(eq(schema.activityTable.id, id))
          .limit(1);
        return liveWorkspace(activity);
      }

      case "comment": {
        const [comment] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            taskDeletedAt: schema.taskTable.deletedAt,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.activityTable)
          .innerJoin(
            schema.taskTable,
            eq(schema.activityTable.taskId, schema.taskTable.id),
          )
          .innerJoin(
            schema.projectTable,
            eq(schema.taskTable.projectId, schema.projectTable.id),
          )
          .where(
            and(
              eq(schema.activityTable.id, id),
              eq(schema.activityTable.type, "comment"),
            ),
          )
          .limit(1);
        return liveWorkspace(comment);
      }

      case "column": {
        const [column] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.columnTable)
          .innerJoin(
            schema.projectTable,
            eq(schema.columnTable.projectId, schema.projectTable.id),
          )
          .where(eq(schema.columnTable.id, id))
          .limit(1);
        return liveWorkspace(column);
      }

      case "workflowRule": {
        const [workflowRule] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.workflowRuleTable)
          .innerJoin(
            schema.projectTable,
            eq(schema.workflowRuleTable.projectId, schema.projectTable.id),
          )
          .where(eq(schema.workflowRuleTable.id, id))
          .limit(1);
        return liveWorkspace(workflowRule);
      }

      case "customField": {
        const [field] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.customFieldDefinitionTable)
          .innerJoin(
            schema.projectTable,
            eq(
              schema.customFieldDefinitionTable.projectId,
              schema.projectTable.id,
            ),
          )
          .where(eq(schema.customFieldDefinitionTable.id, id))
          .limit(1);
        return liveWorkspace(field);
      }

      // Trash routes (C7): only a trashed task, or a trashed project, counts.
      case "trashedTask": {
        const [task] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            taskDeletedAt: schema.taskTable.deletedAt,
          })
          .from(schema.taskTable)
          .innerJoin(
            schema.projectTable,
            eq(schema.taskTable.projectId, schema.projectTable.id),
          )
          .where(eq(schema.taskTable.id, id))
          .limit(1);
        return trashedWorkspace(
          task && { ...task, deletedAt: task.taskDeletedAt },
        );
      }

      case "trashedProject": {
        const [project] = await db
          .select({
            workspaceId: schema.projectTable.workspaceId,
            projectId: schema.projectTable.id,
            projectDeletedAt: schema.projectTable.deletedAt,
          })
          .from(schema.projectTable)
          .where(eq(schema.projectTable.id, id))
          .limit(1);
        return trashedWorkspace(
          project && { ...project, deletedAt: project.projectDeletedAt },
        );
      }

      // Skills and memory notes: the workspace only. Who may see or change
      // one (private, per person, a restricted project) is the route's check.
      case "aiSkill": {
        const [skill] = await db
          .select({ workspaceId: aiSkillTable.workspaceId })
          .from(aiSkillTable)
          .where(eq(aiSkillTable.id, id))
          .limit(1);
        return liveWorkspace(skill);
      }

      case "aiMemoryNote": {
        const [note] = await db
          .select({ workspaceId: aiMemoryNoteTable.workspaceId })
          .from(aiMemoryNoteTable)
          .where(eq(aiMemoryNoteTable.id, id))
          .limit(1);
        return liveWorkspace(note);
      }

      default:
        return NO_LOOKUP;
    }
  } catch (error) {
    console.error(`Error looking up workspaceId for ${resource}:`, error);
    return NO_LOOKUP;
  }
}

export const workspaceAccess = {
  fromQuery: (key = "workspaceId") =>
    workspaceAccessMiddleware({ sources: [{ type: "query", key }] }),

  fromBody: (key = "workspaceId") =>
    workspaceAccessMiddleware({ sources: [{ type: "body", key }] }),

  fromParam: (key = "workspaceId") =>
    workspaceAccessMiddleware({ sources: [{ type: "param", key }] }),

  fromProject: (idKey = "id", options: { notFoundMessage?: string } = {}) =>
    workspaceAccessMiddleware({
      sources: [{ type: "lookup", resource: "project", idKey }],
      ...options,
    }),

  fromTask: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "task", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromTaskId: (idKey = "taskId", options: { notFoundMessage?: string } = {}) =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "task", idKey },
        { type: "query", key: "workspaceId" },
      ],
      ...options,
    }),

  fromTasks: (idKey = "taskIds") =>
    workspaceAccessMiddleware({
      sources: [{ type: "lookupMany", resource: "task", idKey }],
    }),

  fromLabel: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "label", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromTimeEntry: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "timeEntry", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromActivity: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "activity", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromComment: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "comment", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromColumn: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "column", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromWorkflowRule: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "workflowRule", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromCustomField: (idKey = "id", options: { notFoundMessage?: string } = {}) =>
    workspaceAccessMiddleware({
      sources: [{ type: "lookup", resource: "customField", idKey }],
      ...options,
    }),

  /** A task in the trash (C7); live or unknown tasks answer 404. */
  fromTrashedTask: (idKey = "taskId") =>
    workspaceAccessMiddleware({
      sources: [{ type: "lookup", resource: "trashedTask", idKey }],
      notFoundMessage: "Task not found in the trash",
    }),

  /** A project in the trash (C7); live or unknown projects answer 404. */
  fromTrashedProject: (idKey = "projectId") =>
    workspaceAccessMiddleware({
      sources: [{ type: "lookup", resource: "trashedProject", idKey }],
      notFoundMessage: "Project not found in the trash",
    }),

  /** An AI skill by id, else `?workspaceId=`. */
  fromAiSkill: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "aiSkill", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  /** An AI memory note by id, else `?workspaceId=`. */
  fromAiMemoryNote: (idKey = "id") =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "aiMemoryNote", idKey },
        { type: "query", key: "workspaceId" },
      ],
    }),

  fromProjectId: (
    idKey = "projectId",
    options: { notFoundMessage?: string } = {},
  ) =>
    workspaceAccessMiddleware({
      sources: [
        { type: "lookup", resource: "project", idKey },
        { type: "query", key: "workspaceId" },
      ],
      ...options,
    }),
};
