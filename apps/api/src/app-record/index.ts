import { HTTPException } from "hono/http-exception";
import { requireEntitlement } from "../billing/require-entitlement-middleware";
import db from "../database";
import { publishEvent } from "../events";
import { STOCK_SETTINGS_CHANGED } from "../inventory/types";
import { LOT_QUANTITY_ACTIONS, LOT_RECORD_TYPE } from "../lot/types";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  type requestHiddenProjectIds,
  requestHiddenTaskProjectIds,
} from "../project/visibility";
import {
  decodeHistoryCursor,
  listRecordHistory,
} from "../record-event/service";
import { hideRestrictedFiles } from "../record-file/history";
import { memberRole } from "../record-file/service";
import {
  createTaskFromRecord,
  hideUnreadTasks,
  linkRecordToTask,
  listRecordsForTask,
  listTasksForRecord,
  loadWorkspaceTask,
  TASK_NOT_FOUND,
  unlinkRecordFromTask,
} from "../record-link/service";
import { assertTaskUnlocked } from "../task-approval/guards";
import { CSV_BOM, csvLine } from "../task-export/encoders/csv";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { validateAndParseDate } from "../utils/validate-dates";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import {
  assertRecordAccess,
  assertRecordTypeOn,
  readableRecordTypes,
  recordViewer,
} from "./access";
import recordFacts from "./facts-routes";
import {
  type AppRecordSummary,
  appRecordTypes,
  getAppRecordType,
  visibleSummaries,
} from "./registry";
import {
  createdRecordTaskSchema,
  recordHistorySchema,
  recordLinkResultSchema,
  recordTaskListSchema,
  recordUnlinkResultSchema,
  taskRecordListSchema,
} from "./response";
import {
  createTaskFromRecordBody,
  historyQuery,
  linkTaskBody,
  recordParam,
  recordTaskParam,
  recordTypeParam,
  taskRecordsParam,
} from "./schema";

// Platform services for app records (tag "App records"): links to tasks,
// "create task from record", history and CSV export. One set of routes for
// every record type; each checks the type's app switch and permissions
// (app-record/access.ts), which is the app gate for these routes. Mounted
// under /workspace.

const TAGS = ["App records"];
const RECORD_ERRORS = {
  403: errorResponse(
    "No workspace access, missing the record type's permission, or its app is off (code APP_DISABLED)",
  ),
  404: errorResponse(
    "Unknown record type, or the record is not in the workspace",
  ),
} as const;

/** Rows a CSV export holds at most; the answer says when it was cut. */
export const MAX_EXPORT_ROWS = 10_000;

type Variables = BaseVariables & { workspaceId: string };

const listTasksRoute = createRoute({
  method: "get",
  operationId: "listRecordTasks",
  path: "/{workspaceId}/records/{recordType}/{recordId}/tasks",
  tags: TAGS,
  summary: "List a record's linked tasks",
  description:
    "Tasks linked to an app record, oldest link first, with status and project. Tasks in the trash or in projects the caller can't see are left out. Needs the record type's read permission and its app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordParam },
  responses: {
    200: jsonResponse("The linked tasks", recordTaskListSchema),
    ...RECORD_ERRORS,
  },
});

const linkTaskRoute = createRoute({
  method: "post",
  operationId: "linkRecordTask",
  path: "/{workspaceId}/records/{recordType}/{recordId}/tasks",
  tags: TAGS,
  summary: "Link a task to a record",
  description:
    "Links a task of the same workspace to the record and writes the record's history. Linking twice changes nothing. Needs the record type's update permission, task:update in the task's project, a task the caller can see that is not locked, and the app on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ task: ["update"] }),
  ] as const,
  request: {
    params: recordParam,
    body: {
      required: true,
      content: { "application/json": { schema: linkTaskBody } },
    },
  },
  responses: {
    200: jsonResponse("Whether a link was added", recordLinkResultSchema),
    400: errorResponse("The record already links the most tasks allowed"),
    ...RECORD_ERRORS,
    409: errorResponse("The task is locked"),
  },
});

const unlinkTaskRoute = createRoute({
  method: "delete",
  operationId: "unlinkRecordTask",
  path: "/{workspaceId}/records/{recordType}/{recordId}/tasks/{taskId}",
  tags: TAGS,
  summary: "Unlink a task from a record",
  description:
    "Removes the link; the task stays. Needs the record type's update permission, task:update in the task's project and the app on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ task: ["update"] }),
  ] as const,
  request: { params: recordTaskParam },
  responses: {
    200: jsonResponse("Whether a link was removed", recordUnlinkResultSchema),
    ...RECORD_ERRORS,
    409: errorResponse("The task is locked"),
  },
});

const createTaskRoute = createRoute({
  method: "post",
  operationId: "createTaskFromRecord",
  path: "/{workspaceId}/records/{recordType}/{recordId}/tasks/new",
  tags: TAGS,
  summary: "Create a task from a record",
  description:
    "Creates a task in a project the caller can see and links it to the record (role created_from) in one transaction. Without `status` the task starts in the project's entry column. Needs the record type's update permission, task:create in the target project and the app on.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ task: ["create"] }),
    requireEntitlement,
  ] as const,
  request: {
    params: recordParam,
    body: {
      required: true,
      content: { "application/json": { schema: createTaskFromRecordBody } },
    },
  },
  responses: {
    200: jsonResponse("The created task", createdRecordTaskSchema),
    400: errorResponse("An invalid field, status or assignee"),
    ...RECORD_ERRORS,
  },
});

const historyRoute = createRoute({
  method: "get",
  operationId: "getRecordHistory",
  path: "/{workspaceId}/records/{recordType}/{recordId}/history",
  tags: TAGS,
  summary: "Get a record's history",
  description:
    "The record's append-only history, newest first, a page at a time. Needs the record type's read permission and its app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordParam, query: historyQuery },
  responses: {
    200: jsonResponse("A page of history", recordHistorySchema),
    400: errorResponse("An invalid cursor"),
    ...RECORD_ERRORS,
  },
});

const exportRoute = createRoute({
  method: "get",
  operationId: "exportRecordList",
  path: "/{workspaceId}/records/{recordType}/export",
  tags: TAGS,
  summary: "Export an app list as CSV",
  description: `The record type's list as a CSV attachment (UTF-8 with a byte-order mark; text that a spreadsheet would read as a formula starts with an apostrophe). Query parameters are the list's own filters. At most ${MAX_EXPORT_ROWS} rows; the header X-Margaya-Truncated is true when more matched. Needs the record type's read permission and its app on.`,
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordTypeParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: RECORD_ERRORS[403],
    404: errorResponse("Unknown record type, or one without a list export"),
  },
});

const taskRecordsRoute = createRoute({
  method: "get",
  operationId: "listTaskRecords",
  path: "/{workspaceId}/tasks/{taskId}/records",
  tags: TAGS,
  summary: "List a task's linked records",
  description:
    "App records linked to a task, of the apps that are on and whose read permission the caller holds. Needs access to the task.",
  middleware: [workspaceAccess.fromTaskId("taskId")] as const,
  request: { params: taskRecordsParam },
  responses: {
    200: jsonResponse("The linked records", taskRecordListSchema),
    404: errorResponse(TASK_NOT_FOUND),
  },
});

/**
 * A live task of the workspace the caller can see (else 404), with
 * task:update in its project under that project's role ceiling (else 403),
 * and not locked (else 409).
 */
async function assertLinkableTask(
  c: Parameters<typeof requestHiddenProjectIds>[0],
  workspaceId: string,
  taskId: string,
) {
  const task = await loadWorkspaceTask(db, workspaceId, taskId);
  if (!task) throw new HTTPException(404, { message: TASK_NOT_FOUND });
  await assertProjectPermission(
    c,
    task.projectId,
    { task: ["update"] },
    {
      notFound: TASK_NOT_FOUND,
      forbidden: "Missing task:update permission in the task's project",
    },
  );
  await assertTaskUnlocked(taskId);
  return task;
}

const appRecord = apiRouter<Variables>()
  .openapi(listTasksRoute, async (c) => {
    const params = c.req.valid("param");
    await assertRecordAccess(c, { ...params, need: "read" });
    const tasks = await listTasksForRecord({
      ...params,
      hidden: await requestHiddenTaskProjectIds(c),
    });
    return c.json({ tasks }, 200);
  })
  .openapi(linkTaskRoute, async (c) => {
    const params = c.req.valid("param");
    const { taskId } = c.req.valid("json");
    await assertRecordAccess(c, { ...params, need: "update" });
    const task = await assertLinkableTask(c, params.workspaceId, taskId);
    const userId = c.get("userId");
    const { linked } = await db.transaction((tx) =>
      linkRecordToTask(tx, { ...params, taskId, userId }),
    );
    if (linked) {
      await publishEvent("record.task_linked", {
        ...params,
        taskId,
        projectId: task.projectId,
        userId,
      });
    }
    return c.json({ linked }, 200);
  })
  .openapi(unlinkTaskRoute, async (c) => {
    const { taskId, ...params } = c.req.valid("param");
    await assertRecordAccess(c, { ...params, need: "update" });
    const task = await assertLinkableTask(c, params.workspaceId, taskId);
    const userId = c.get("userId");
    const removed = await db.transaction((tx) =>
      unlinkRecordFromTask(tx, { ...params, taskId, userId }),
    );
    if (removed) {
      await publishEvent("record.task_unlinked", {
        ...params,
        taskId,
        projectId: task.projectId,
        userId,
      });
    }
    return c.json({ removed }, 200);
  })
  .openapi(createTaskRoute, async (c) => {
    const params = c.req.valid("param");
    const body = c.req.valid("json");
    await assertRecordAccess(c, { ...params, need: "update" });
    // The new task's project: visible (else 404) with task:create there
    // under its role ceiling (else 403).
    await assertProjectPermission(
      c,
      body.projectId,
      { task: ["create"] },
      {
        notFound: "Project not found",
        forbidden: "Missing task:create permission in the project",
      },
    );
    const task = await createTaskFromRecord({
      ...params,
      projectId: body.projectId,
      userId: c.get("userId"),
      title: body.title,
      description: body.description,
      dueDate:
        body.dueDate !== undefined
          ? validateAndParseDate(body.dueDate, "dueDate")
          : undefined,
      status: body.status,
      assigneeIds: body.assigneeIds,
    });
    return c.json(
      {
        taskId: task.id,
        projectId: task.projectId,
        number: task.number,
        title: task.title,
      },
      200,
    );
  })
  .openapi(historyRoute, async (c) => {
    const params = c.req.valid("param");
    const { cursor, limit } = c.req.valid("query");
    const { viewer } = await assertRecordAccess(c, { ...params, need: "read" });
    const decoded = cursor ? decodeHistoryCursor(cursor) : null;
    if (cursor && !decoded) {
      throw new HTTPException(400, { message: "cursor: invalid" });
    }
    const page = await listRecordHistory({ ...params, limit, cursor: decoded });
    const role = await memberRole(viewer.userId, viewer.workspaceId);
    const seesStock = await hasWorkspacePermission(c, { stock: ["read"] });
    const events = await hideUnreadTasks(
      await hideRestrictedFiles(params, role, page.events),
      await requestHiddenTaskProjectIds(c),
    );
    return c.json(
      {
        ...page,
        events: seesStock
          ? events
          : events.map((event) => {
              // An item's history also holds its planning numbers per site.
              if (event.action === STOCK_SETTINGS_CHANGED) {
                return { ...event, changes: {} };
              }
              // A lot's says how much was split off or merged.
              if (
                params.recordType === LOT_RECORD_TYPE &&
                LOT_QUANTITY_ACTIONS.has(event.action)
              ) {
                const { quantity: _, ...changes } = event.changes;
                return { ...event, changes };
              }
              return event;
            }),
      },
      200,
    );
  })
  .openapi(exportRoute, async (c) => {
    const { workspaceId, recordType } = c.req.valid("param");
    const definition = getAppRecordType(recordType);
    if (!definition?.exportList) {
      throw new HTTPException(404, { message: "Unknown record type" });
    }
    if (!(await hasWorkspacePermission(c, definition.permissions.read))) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    await assertRecordTypeOn(workspaceId, definition);
    const { columns, rows, fileName } = definition.exportList;
    const viewer = await recordViewer(c.get("userId"), workspaceId);
    const capped = await viewer.cappedProjectIds?.(definition.permissions.read);
    const all = await rows(workspaceId, c.req.query(), MAX_EXPORT_ROWS + 1, {
      ...viewer,
      hiddenProjectIds: new Set([
        ...viewer.hiddenProjectIds,
        ...(capped ?? []),
      ]),
    });
    const truncated = all.length > MAX_EXPORT_ROWS;
    let out = CSV_BOM + csvLine(columns);
    for (const row of all.slice(0, MAX_EXPORT_ROWS)) out += csvLine(row);
    const date = new Date().toISOString().slice(0, 10);
    await publishEvent("record.list_exported", {
      workspaceId,
      recordType,
      userId: c.get("userId"),
      rows: Math.min(all.length, MAX_EXPORT_ROWS),
    });
    return new Response(out, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}-${date}.csv"`,
        "Cache-Control": "no-store",
        "X-Margaya-Truncated": String(truncated),
      },
    });
  })
  .openapi(taskRecordsRoute, async (c) => {
    const { workspaceId, taskId } = c.req.valid("param");
    if (c.get("workspaceId") !== workspaceId) {
      throw new HTTPException(404, { message: TASK_NOT_FOUND });
    }
    const links = await listRecordsForTask(workspaceId, taskId);
    if (links.length === 0) return c.json({ records: [] }, 200);
    const readable = await readableRecordTypes(
      c,
      workspaceId,
      await enabledWorkspaceApps(workspaceId),
      appRecordTypes(),
    );
    const byType = new Map(
      readable.map((definition) => [definition.type, definition]),
    );
    const records = [];
    const idsByType = new Map<string, string[]>();
    for (const link of links) {
      if (!byType.has(link.recordType)) continue;
      const ids = idsByType.get(link.recordType) ?? [];
      ids.push(link.recordId);
      idsByType.set(link.recordType, ids);
    }
    const viewer = await recordViewer(c.get("userId"), workspaceId);
    const summaries = new Map<string, Map<string, AppRecordSummary>>();
    for (const [type, ids] of idsByType) {
      const definition = byType.get(type);
      if (!definition) continue;
      // Records of projects hidden from the caller are left out.
      const visible = await visibleSummaries(
        definition,
        viewer,
        (await definition.load(workspaceId, ids)).values(),
      );
      summaries.set(
        type,
        new Map(visible.map((summary) => [summary.id, summary])),
      );
    }
    for (const link of links) {
      const summary = summaries.get(link.recordType)?.get(link.recordId);
      if (!summary) continue;
      records.push({
        recordType: link.recordType,
        id: summary.id,
        number: summary.number,
        title: summary.title,
        status: summary.status,
        path: summary.path,
        archived: Boolean(summary.archived),
        role: link.role as "related" | "created_from",
        linkedAt: link.linkedAt,
      });
    }
    return c.json({ records }, 200);
  })
  .route("/", recordFacts);

export default appRecord;
