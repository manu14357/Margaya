import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { projectTable } from "../database/schema";
import { idempotent } from "../idempotency/middleware";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { normalizeApiServerUrl } from "../utils/openapi-spec";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { validateWorkspaceAccess } from "../utils/validate-workspace-access";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  checklistAccess,
  requireInspectionsForEntity,
  requireInspectionsForProject,
  requireInspectionsForTask,
  runAccess,
} from "./access";
import {
  createChecklist,
  deleteChecklist,
  getChecklist,
  listChecklists,
  updateChecklist,
} from "./checklists";
import { createFollowUp, type TaskCreateProbe } from "./follow-up";
import {
  exportProjectRunsCsv,
  listProjectRuns,
  MAX_EXPORT_ROWS,
  taskInspections,
} from "./list";
import { type Caller, runDetail } from "./queries";
import {
  deletedSchema,
  inspectionChecklistListSchema,
  inspectionChecklistSchema,
  inspectionFollowUpSchema,
  inspectionRunListSchema,
  inspectionRunSchema,
  taskInspectionsSchema,
} from "./response";
import {
  amendRun,
  answerItem,
  completeRun,
  createRun,
  deleteRun,
  recordRun,
  startRun,
} from "./runs";
import {
  amendBody,
  answerBody,
  checklistIdParam,
  completeRunBody,
  createChecklistBody,
  createRunBody,
  exportRunsQuery,
  followUpBody,
  listChecklistsQuery,
  listRunsQuery,
  projectIdParam,
  recordRunBody,
  runIdParam,
  runItemParam,
  startRunBody,
  taskIdParam,
  updateChecklistBody,
} from "./schema";
import "./subscribers";

// Inspection checklists (rank 5 of the frontline round): reusable, versioned
// pass/fail checklists per project, runs recorded on tasks by a named
// performer with a sign-off, scores, amendments and follow-up tasks for
// failed items. Reading needs task:read (checklists project:read), running
// task:update, managing checklists project:update. Every route answers 403
// while the project's Inspections feature is off.

const TAGS = ["Inspections"];

const readProject = [
  workspaceAccess.fromProject("projectId"),
  requireWorkspacePermission({ project: ["read"] }),
  requireInspectionsForProject,
] as const;
const manageProject = [
  workspaceAccess.fromProject("projectId"),
  requireWorkspacePermission({ project: ["update"] }),
  requireInspectionsForProject,
] as const;
const readRunsOfProject = [
  workspaceAccess.fromProject("projectId"),
  requireWorkspacePermission({ task: ["read"] }),
  requireInspectionsForProject,
] as const;
const readChecklist = [
  checklistAccess(),
  requireWorkspacePermission({ project: ["read"] }),
  requireInspectionsForEntity,
] as const;
const manageChecklist = [
  checklistAccess(),
  requireWorkspacePermission({ project: ["update"] }),
  requireInspectionsForEntity,
] as const;
const readTask = [
  workspaceAccess.fromTaskId("taskId"),
  requireWorkspacePermission({ task: ["read"] }),
  requireInspectionsForTask,
] as const;
const writeTask = [
  workspaceAccess.fromTaskId("taskId"),
  requireWorkspacePermission({ task: ["update"] }),
  requireInspectionsForTask,
] as const;
const readRun = [
  runAccess(),
  requireWorkspacePermission({ task: ["read"] }),
  requireInspectionsForEntity,
] as const;
const writeRun = [
  runAccess(),
  requireWorkspacePermission({ task: ["update"] }),
  requireInspectionsForEntity,
] as const;

const featureOff =
  "No workspace access, a missing permission, or Inspections is off for the project";

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

/** Where asset URLs point: MARGAYA_API_URL, else this request's origin. */
function apiBaseUrl(c: Context) {
  return normalizeApiServerUrl(
    process.env.MARGAYA_API_URL || new URL(c.req.url).origin,
  );
}

async function callerOf(c: Context): Promise<Caller> {
  return {
    userId: c.get("userId") as string,
    canManage: await hasWorkspacePermission(c, { project: ["update"] }),
    canWrite: await hasWorkspacePermission(c, { task: ["update"] }),
    canReadAssets: await hasWorkspacePermission(c, { asset: ["read"] }),
    canUpdateAssets: await hasWorkspacePermission(c, { asset: ["update"] }),
    apiBaseUrl: apiBaseUrl(c),
  };
}

/** asset:read: run summaries show their register asset. */
async function assetAccess(c: Context) {
  return { assets: await hasWorkspacePermission(c, { asset: ["read"] }) };
}

/**
 * task:create in another project of the request's workspace, with that
 * project's restricted-role ceiling (the request's own project is set
 * back afterwards).
 */
function taskCreateProbe(c: Context): TaskCreateProbe {
  return async (projectId) => {
    const userId = c.get("userId") as string;
    const workspaceId = c.get("workspaceId") as string;
    const [project] = await db
      .select({ workspaceId: projectTable.workspaceId })
      .from(projectTable)
      .where(eq(projectTable.id, projectId))
      .limit(1);
    if (!project || project.workspaceId !== workspaceId) return "hidden";
    try {
      await validateWorkspaceAccess(
        userId,
        workspaceId,
        c.get("apiKey")?.id,
        projectId,
      );
    } catch (error) {
      if (error instanceof HTTPException && error.status === 404) {
        return "hidden";
      }
      if (error instanceof HTTPException && error.status === 403) {
        return "forbidden";
      }
      throw error;
    }
    const savedProject = c.get("projectId");
    const savedProjects = c.get("projectIds");
    c.set("projectId", projectId);
    c.set("projectIds", undefined);
    try {
      return (await hasWorkspacePermission(c, { task: ["create"] }))
        ? "ok"
        : "forbidden";
    } finally {
      c.set("projectId", savedProject);
      c.set("projectIds", savedProjects);
    }
  };
}

// --- Checklists ---------------------------------------------------------

const listChecklistsRoute = createRoute({
  method: "get",
  operationId: "listInspectionChecklists",
  path: "/project/{projectId}/checklists",
  tags: TAGS,
  summary: "List inspection checklists",
  description:
    "The project's inspection checklists with the items of their current version, by name. Archived ones only with includeArchived=true.",
  middleware: [...readProject] as const,
  request: { params: projectIdParam, query: listChecklistsQuery },
  responses: {
    200: jsonResponse("The checklists", inspectionChecklistListSchema),
    403: errorResponse(featureOff),
    404: errorResponse("Project not found"),
  },
});

const createChecklistRoute = createRoute({
  method: "post",
  operationId: "createInspectionChecklist",
  path: "/project/{projectId}/checklists",
  tags: TAGS,
  summary: "Create inspection checklist",
  description:
    "A reusable checklist with sections and items (pass/fail/N-A, number with limits, text, photo), scoring and follow-up settings. Needs project:update.",
  middleware: [...manageProject] as const,
  request: { params: projectIdParam, body: jsonBody(createChecklistBody) },
  responses: {
    200: jsonResponse("The checklist", inspectionChecklistSchema),
    400: errorResponse(
      "Invalid body, duplicate item ids, inverted limits, or a follow-up project or assignee out of reach",
    ),
    403: errorResponse(featureOff),
    404: errorResponse("Project not found"),
  },
});

const getChecklistRoute = createRoute({
  method: "get",
  operationId: "getInspectionChecklist",
  path: "/checklist/{checklistId}",
  tags: TAGS,
  summary: "Get inspection checklist",
  description: "One checklist with the items of its current version.",
  middleware: [...readChecklist] as const,
  request: { params: checklistIdParam },
  responses: {
    200: jsonResponse("The checklist", inspectionChecklistSchema),
    403: errorResponse(featureOff),
    404: errorResponse("Checklist not found"),
  },
});

const updateChecklistRoute = createRoute({
  method: "patch",
  operationId: "updateInspectionChecklist",
  path: "/checklist/{checklistId}",
  tags: TAGS,
  summary: "Update inspection checklist",
  description:
    "Change the name, settings or items, or archive it. Changed items create a new version; inspections already started keep theirs. Needs project:update.",
  middleware: [...manageChecklist] as const,
  request: { params: checklistIdParam, body: jsonBody(updateChecklistBody) },
  responses: {
    200: jsonResponse("The checklist", inspectionChecklistSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(featureOff),
    404: errorResponse("Checklist not found"),
  },
});

const deleteChecklistRoute = createRoute({
  method: "delete",
  operationId: "deleteInspectionChecklist",
  path: "/checklist/{checklistId}",
  tags: TAGS,
  summary: "Delete inspection checklist",
  description:
    "Delete a checklist that was never used, with its pending inspections. One with recorded inspections answers 409: archive it instead. Needs project:update.",
  middleware: [...manageChecklist] as const,
  request: { params: checklistIdParam },
  responses: {
    200: jsonResponse("The deleted checklist's id", deletedSchema),
    403: errorResponse(featureOff),
    404: errorResponse("Checklist not found"),
    409: errorResponse("The checklist has recorded inspections"),
  },
});

// --- Runs on a task -----------------------------------------------------

const taskInspectionsRoute = createRoute({
  method: "get",
  operationId: "listTaskInspections",
  path: "/task/{taskId}",
  tags: TAGS,
  summary: "List a task's inspections",
  description:
    "The task's inspections, newest first, and the inspection item it follows up when it was opened from a failed item.",
  middleware: [...readTask] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("The task's inspections", taskInspectionsSchema),
    403: errorResponse(featureOff),
    404: errorResponse("Task not found"),
  },
});

const createRunRoute = createRoute({
  method: "post",
  operationId: "createInspection",
  path: "/task/{taskId}",
  tags: TAGS,
  summary: "Add an inspection to a task",
  description:
    "Attach a checklist of the task's project as a pending inspection, or start it at once with start=true (the caller becomes the performer). When the task repeats, each next instance gets a fresh pending inspection. Needs task:update.",
  middleware: [...writeTask] as const,
  request: { params: taskIdParam, body: jsonBody(createRunBody) },
  responses: {
    200: jsonResponse("The inspection", inspectionRunSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(featureOff),
    404: errorResponse("Task or checklist not found"),
    409: errorResponse("The checklist is archived"),
  },
});

const recordRunRoute = createRoute({
  method: "post",
  operationId: "recordInspection",
  path: "/task/{taskId}/record",
  tags: TAGS,
  summary: "Record a whole inspection",
  description:
    "Start, answer and complete an inspection in one call, with the caller as performer and the sign-off statement. Nothing is stored when an answer is invalid or a required item or photo is missing. Needs task:update.",
  middleware: [...writeTask] as const,
  request: { params: taskIdParam, body: jsonBody(recordRunBody) },
  responses: {
    200: jsonResponse("The completed inspection", inspectionRunSchema),
    400: errorResponse(
      "Invalid answers, unknown items, photos of another task, or missing required answers or photos",
    ),
    403: errorResponse(featureOff),
    404: errorResponse("Task, checklist or item not found"),
    409: errorResponse("The checklist is archived"),
  },
});

const getRunRoute = createRoute({
  method: "get",
  operationId: "getInspection",
  path: "/run/{runId}",
  tags: TAGS,
  summary: "Get an inspection",
  description:
    "One inspection with its items, answers, photos, follow-up tasks, amendments, sign-off, progress and what the caller may do.",
  middleware: [...readRun] as const,
  request: { params: runIdParam },
  responses: {
    200: jsonResponse("The inspection", inspectionRunSchema),
    403: errorResponse(featureOff),
    404: errorResponse("Inspection not found"),
  },
});

const startRunRoute = createRoute({
  method: "post",
  operationId: "startInspection",
  path: "/run/{runId}/start",
  tags: TAGS,
  summary: "Start an inspection",
  description:
    "Start a pending inspection on the checklist's current version; the caller becomes the performer. Needs task:update.",
  middleware: [...writeRun, idempotent()] as const,
  request: { params: runIdParam, body: jsonBody(startRunBody) },
  responses: {
    200: jsonResponse("The inspection", inspectionRunSchema),
    403: errorResponse(featureOff),
    404: errorResponse("Inspection not found"),
    409: errorResponse("Already started, or the checklist is archived"),
  },
});

const answerRoute = createRoute({
  method: "put",
  operationId: "answerInspectionItem",
  path: "/run/{runId}/items/{itemId}",
  tags: TAGS,
  summary: "Answer an inspection item",
  description:
    "Record or change one item's answer on an inspection in progress (its performer only). Omitted fields keep their value. Number items pass or fail by their limits.",
  middleware: [...writeRun, idempotent()] as const,
  request: { params: runItemParam, body: jsonBody(answerBody) },
  responses: {
    200: jsonResponse("The inspection", inspectionRunSchema),
    400: errorResponse(
      "A field that does not apply to the item, or a photo of another task",
    ),
    403: errorResponse(`${featureOff}, or the caller is not the performer`),
    404: errorResponse("Inspection or item not found"),
    409: errorResponse("Not in progress"),
  },
});

const completeRunRoute = createRoute({
  method: "post",
  operationId: "completeInspection",
  path: "/run/{runId}/complete",
  tags: TAGS,
  summary: "Complete an inspection",
  description:
    "The performer's sign-off: scores the inspection, records who, when and the statement, and makes it read-only. With automatic follow-ups, opens a task for each failed item.",
  middleware: [...writeRun, idempotent()] as const,
  request: { params: runIdParam, body: jsonBody(completeRunBody) },
  responses: {
    200: jsonResponse("The completed inspection", inspectionRunSchema),
    400: errorResponse("Required answers or photos are missing"),
    403: errorResponse(`${featureOff}, or the caller is not the performer`),
    404: errorResponse("Inspection not found"),
    409: errorResponse("Not in progress"),
  },
});

const amendRunRoute = createRoute({
  method: "post",
  operationId: "amendInspection",
  path: "/run/{runId}/amend",
  tags: TAGS,
  summary: "Amend a completed inspection",
  description:
    "Correct one answer of a completed inspection with a reason. The amendment keeps the answer before and after and the score it moved; the original sign-off stays. The performer, or someone with project:update.",
  middleware: [...writeRun] as const,
  request: { params: runIdParam, body: jsonBody(amendBody) },
  responses: {
    200: jsonResponse("The inspection", inspectionRunSchema),
    400: errorResponse(
      "Nothing changed, a field that does not apply, or a required answer or photo removed",
    ),
    403: errorResponse(`${featureOff}, or neither performer nor manager`),
    404: errorResponse("Inspection or item not found"),
    409: errorResponse("Not completed"),
  },
});

const deleteRunRoute = createRoute({
  method: "delete",
  operationId: "deleteInspection",
  path: "/run/{runId}",
  tags: TAGS,
  summary: "Discard an inspection",
  description:
    "Remove a pending inspection, or one in progress (its performer, or someone with project:update). Completed inspections cannot be deleted.",
  middleware: [...writeRun] as const,
  request: { params: runIdParam },
  responses: {
    200: jsonResponse("The deleted inspection's id", deletedSchema),
    403: errorResponse(featureOff),
    404: errorResponse("Inspection not found"),
    409: errorResponse("The inspection is completed"),
  },
});

const followUpRoute = createRoute({
  method: "post",
  operationId: "createInspectionFollowUp",
  path: "/run/{runId}/items/{itemId}/follow-up",
  tags: TAGS,
  summary: "Open a follow-up task",
  description:
    "Create a task for a failed item, in this project or another project of the workspace (task:create there), with a link back to the inspection, the recorded evidence and photos, and the checklist's default assignee and due date.",
  middleware: [...writeRun] as const,
  request: { params: runItemParam, body: jsonBody(followUpBody) },
  responses: {
    200: jsonResponse("The follow-up task", inspectionFollowUpSchema),
    400: errorResponse("The item did not fail, or the project is archived"),
    403: errorResponse(`${featureOff}, or no task:create in the project`),
    404: errorResponse("Inspection, item or project not found"),
    409: errorResponse(
      "Follow-ups are off, the inspection has not started, or the item already has one",
    ),
  },
});

// --- Project list -------------------------------------------------------

const listRunsRoute = createRoute({
  method: "get",
  operationId: "listProjectInspections",
  path: "/project/{projectId}/runs",
  tags: TAGS,
  summary: "List a project's inspections",
  description:
    "The project's inspections, newest first, filtered by date, checklist, outcome, status and performer, with totals and the fail rate for the filters. Page with `cursor`.",
  middleware: [...readRunsOfProject] as const,
  request: { params: projectIdParam, query: listRunsQuery },
  responses: {
    200: jsonResponse("A page of inspections", inspectionRunListSchema),
    400: errorResponse("Invalid query or cursor"),
    403: errorResponse(featureOff),
    404: errorResponse("Project not found"),
  },
});

const exportRunsRoute = createRoute({
  method: "get",
  operationId: "exportProjectInspections",
  path: "/project/{projectId}/runs/export",
  tags: TAGS,
  summary: "Export inspections as CSV",
  description: `The filtered inspections as a CSV attachment (UTF-8 with a byte-order mark), one row per inspection, newest first, at most ${MAX_EXPORT_ROWS.toLocaleString("en-US")}.`,
  middleware: [...readRunsOfProject] as const,
  request: { params: projectIdParam, query: exportRunsQuery },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    400: errorResponse("Invalid query"),
    403: errorResponse(featureOff),
    404: errorResponse("Project not found"),
  },
});

const inspection = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listChecklistsRoute, async (c) =>
    c.json(
      await listChecklists(
        c.req.valid("param").projectId,
        c.req.valid("query").includeArchived === "true",
      ),
      200,
    ),
  )
  .openapi(createChecklistRoute, async (c) =>
    c.json(
      await createChecklist({
        projectId: c.req.valid("param").projectId,
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        body: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(getChecklistRoute, async (c) =>
    c.json(await getChecklist(c.req.valid("param").checklistId), 200),
  )
  .openapi(updateChecklistRoute, async (c) =>
    c.json(
      await updateChecklist({
        checklistId: c.req.valid("param").checklistId,
        userId: c.get("userId"),
        body: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(deleteChecklistRoute, async (c) =>
    c.json(
      await deleteChecklist(c.req.valid("param").checklistId, c.get("userId")),
      200,
    ),
  )
  .openapi(taskInspectionsRoute, async (c) =>
    c.json(
      await taskInspections(
        c.req.valid("param").taskId,
        c.get("userId"),
        await assetAccess(c),
      ),
      200,
    ),
  )
  .openapi(recordRunRoute, async (c) => {
    const body = c.req.valid("json");
    return c.json(
      await recordRun({
        taskId: c.req.valid("param").taskId,
        ...body,
        caller: await callerOf(c),
        probe: taskCreateProbe(c),
      }),
      200,
    );
  })
  .openapi(createRunRoute, async (c) =>
    c.json(
      await createRun({
        taskId: c.req.valid("param").taskId,
        ...c.req.valid("json"),
        caller: await callerOf(c),
      }),
      200,
    ),
  )
  .openapi(getRunRoute, async (c) =>
    c.json(await runDetail(c.req.valid("param").runId, await callerOf(c)), 200),
  )
  .openapi(startRunRoute, async (c) =>
    c.json(
      await startRun({
        runId: c.req.valid("param").runId,
        ...c.req.valid("json"),
        caller: await callerOf(c),
      }),
      200,
    ),
  )
  .openapi(answerRoute, async (c) => {
    const { runId, itemId } = c.req.valid("param");
    return c.json(
      await answerItem({
        runId,
        itemId,
        input: c.req.valid("json"),
        caller: await callerOf(c),
      }),
      200,
    );
  })
  .openapi(completeRunRoute, async (c) =>
    c.json(
      await completeRun({
        runId: c.req.valid("param").runId,
        statement: c.req.valid("json").statement,
        caller: await callerOf(c),
        probe: taskCreateProbe(c),
      }),
      200,
    ),
  )
  .openapi(amendRunRoute, async (c) => {
    const { itemId, reason, ...input } = c.req.valid("json");
    return c.json(
      await amendRun({
        runId: c.req.valid("param").runId,
        itemId,
        input,
        reason,
        caller: await callerOf(c),
      }),
      200,
    );
  })
  .openapi(deleteRunRoute, async (c) =>
    c.json(
      await deleteRun({
        runId: c.req.valid("param").runId,
        caller: await callerOf(c),
      }),
      200,
    ),
  )
  .openapi(followUpRoute, async (c) => {
    const { runId, itemId } = c.req.valid("param");
    return c.json(
      await createFollowUp({
        runId,
        itemId,
        userId: c.get("userId"),
        projectId: c.req.valid("json").projectId,
        probe: taskCreateProbe(c),
        apiBaseUrl: apiBaseUrl(c),
      }),
      200,
    );
  })
  .openapi(listRunsRoute, async (c) =>
    c.json(
      await listProjectRuns(
        c.req.valid("param").projectId,
        c.req.valid("query"),
        await assetAccess(c),
      ),
      200,
    ),
  )
  .openapi(exportRunsRoute, async (c) => {
    const date = new Date().toISOString().slice(0, 10);
    return new Response(
      await exportProjectRunsCsv(
        c.req.valid("param").projectId,
        c.req.valid("query"),
        await assetAccess(c),
      ),
      {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="inspections-${date}.csv"`,
          "Cache-Control": "no-store",
        },
      },
    );
  });

export default inspection;
