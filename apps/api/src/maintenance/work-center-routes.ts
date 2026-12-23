import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { recordAccess } from "./access";
import { requireWorkspaceApp } from "./platform";
import {
  createProcess,
  deleteProcess,
  listProcesses,
  loadProcess,
  PROCESS_IN_USE,
  PROCESS_NOT_FOUND,
  type ProcessRow,
  updateProcess,
} from "./processes";
import {
  deletedSchema,
  processListSchema,
  processSchema,
  workCenterDeleteSchema,
  workCenterImportSchema,
  workCenterListSchema,
  workCenterSchema,
} from "./response";
import {
  createProcessBody,
  createWorkCenterBody,
  idParam,
  importWorkCentersBody,
  listWorkCentersQuery,
  updateProcessBody,
  updateWorkCenterBody,
  workspaceIdParam,
} from "./schema";
import { MAINTENANCE_APP_KEY } from "./types";
import {
  exportWorkCentersCsv,
  importWorkCenters,
  MAX_IMPORT_BYTES,
} from "./work-center-csv";
import {
  createWorkCenter,
  deleteWorkCenter,
  listWorkCenters,
  loadWorkCenter,
  setWorkCenterActive,
  shapeWorkCenter,
  updateWorkCenter,
  WORK_CENTER_NOT_FOUND,
  type WorkCenterRow,
} from "./work-centers";

// Work centers and processes (tag "Maintenance: work centers"). Reads need
// work_center:read, writes work_center:manage, and every route needs the
// Maintenance app switched on. Responses never carry rates.

const TAGS = ["Maintenance: work centers"];
const app = requireWorkspaceApp(MAINTENANCE_APP_KEY);
const APP_OFF = "The Maintenance app is off in this workspace";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  workCenter: WorkCenterRow;
  process: ProcessRow;
};

const workCenterAccess = recordAccess(
  "workCenter",
  loadWorkCenter,
  WORK_CENTER_NOT_FOUND,
);
const processAccess = recordAccess("process", loadProcess, PROCESS_NOT_FOUND);

const listWorkCentersRoute = createRoute({
  method: "get",
  operationId: "listWorkCenters",
  path: "/workspace/{workspaceId}/work-centers",
  tags: TAGS,
  summary: "List work centers",
  description:
    "Active work centers by default, with their asset, processes and whether they are down now. Needs work_center:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_center: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam, query: listWorkCentersQuery },
  responses: {
    200: jsonResponse("The work centers", workCenterListSchema),
    403: errorResponse(
      `No workspace access, missing work_center:read, or ${APP_OFF}`,
    ),
  },
});

const createWorkCenterRoute = createRoute({
  method: "post",
  operationId: "createWorkCenter",
  path: "/workspace/{workspaceId}/work-centers",
  tags: TAGS,
  summary: "Add a work center",
  description:
    "Adds a work center, optionally wrapping a register asset and naming the processes it runs. Rates are set separately as cost rates. Needs work_center:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_center: ["manage"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createWorkCenterBody } },
    },
  },
  responses: {
    200: jsonResponse("The new work center", workCenterSchema),
    400: errorResponse("An invalid field, site, asset or process"),
    403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
    409: errorResponse("The name or the asset is taken"),
  },
});

const exportWorkCentersRoute = createRoute({
  method: "get",
  operationId: "exportWorkCenters",
  path: "/workspace/{workspaceId}/work-centers/export",
  tags: TAGS,
  summary: "Export work centers as CSV",
  description:
    "Every work center in the import's columns, with assets by code and processes by name. Needs work_center:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_center: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: errorResponse(`Missing work_center:read, or ${APP_OFF}`),
  },
});

const importWorkCentersRoute = createRoute({
  method: "post",
  operationId: "importWorkCenters",
  path: "/workspace/{workspaceId}/work-centers/import",
  tags: TAGS,
  summary: "Import work centers from CSV",
  description:
    "Adds a row whose name is new and updates the work center (without a site) whose name matches. The whole file is checked first; while any row has a problem nothing is written. Needs work_center:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    boundedRequestBody(MAX_IMPORT_BYTES * 2 + 4096),
    requireWorkspacePermission({ work_center: ["manage"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: importWorkCentersBody } },
    },
  },
  responses: {
    200: jsonResponse("What was, or would be, written", workCenterImportSchema),
    403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
    413: errorResponse("The file is larger than 1 MB"),
  },
});

const getWorkCenterRoute = createRoute({
  method: "get",
  operationId: "getWorkCenter",
  path: "/work-centers/{id}",
  tags: TAGS,
  summary: "Get a work center",
  description: "Needs work_center:read.",
  middleware: [
    workCenterAccess,
    requireWorkspacePermission({ work_center: ["read"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The work center", workCenterSchema),
    403: errorResponse(`Missing work_center:read, or ${APP_OFF}`),
    404: errorResponse(WORK_CENTER_NOT_FOUND),
  },
});

const updateWorkCenterRoute = createRoute({
  method: "patch",
  operationId: "updateWorkCenter",
  path: "/work-centers/{id}",
  tags: TAGS,
  summary: "Update a work center",
  description: "Changes the fields sent. Needs work_center:manage.",
  middleware: [
    workCenterAccess,
    requireWorkspacePermission({ work_center: ["manage"] }),
    app,
  ] as const,
  request: {
    params: idParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateWorkCenterBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated work center", workCenterSchema),
    400: errorResponse("An invalid field, site, asset or process"),
    403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
    404: errorResponse(WORK_CENTER_NOT_FOUND),
    409: errorResponse("The name or the asset is taken"),
  },
});

function activeRoute(active: boolean) {
  return createRoute({
    method: "post",
    operationId: active ? "activateWorkCenter" : "deactivateWorkCenter",
    path: active
      ? "/work-centers/{id}/activate"
      : "/work-centers/{id}/deactivate",
    tags: TAGS,
    summary: active ? "Activate a work center" : "Deactivate a work center",
    description: active
      ? "Offers the work center again in pickers and plans. Needs work_center:manage."
      : "Keeps the work center and its history but takes it out of pickers, new orders and plans. Needs work_center:manage.",
    middleware: [
      workCenterAccess,
      requireWorkspacePermission({ work_center: ["manage"] }),
      app,
    ] as const,
    request: { params: idParam },
    responses: {
      200: jsonResponse("The work center", workCenterSchema),
      403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
      404: errorResponse(WORK_CENTER_NOT_FOUND),
    },
  });
}
const activateWorkCenterRoute = activeRoute(true);
const deactivateWorkCenterRoute = activeRoute(false);

const deleteWorkCenterRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkCenter",
  path: "/work-centers/{id}",
  tags: TAGS,
  summary: "Delete a work center",
  description:
    "Deletes the work center only when no order, plan, process or routing uses it; otherwise nothing changes and the answer lists what uses it (deactivate it instead). Needs work_center:manage.",
  middleware: [
    workCenterAccess,
    requireWorkspacePermission({ work_center: ["manage"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("Deleted, or what still uses it", workCenterDeleteSchema),
    403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
    404: errorResponse(WORK_CENTER_NOT_FOUND),
  },
});

const listProcessesRoute = createRoute({
  method: "get",
  operationId: "listProcesses",
  path: "/workspace/{workspaceId}/processes",
  tags: TAGS,
  summary: "List processes",
  description:
    "Every process with the work centers that run it. Needs work_center:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_center: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The processes", processListSchema),
    403: errorResponse(`Missing work_center:read, or ${APP_OFF}`),
  },
});

const createProcessRoute = createRoute({
  method: "post",
  operationId: "createProcess",
  path: "/workspace/{workspaceId}/processes",
  tags: TAGS,
  summary: "Add a process",
  description:
    "An inside process needs at least one work center; an outside process has none. Needs work_center:manage.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_center: ["manage"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createProcessBody } },
    },
  },
  responses: {
    200: jsonResponse("The new process", processSchema),
    400: errorResponse("An invalid field or work center"),
    403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
    409: errorResponse("The name is taken"),
  },
});

const updateProcessRoute = createRoute({
  method: "patch",
  operationId: "updateProcess",
  path: "/processes/{id}",
  tags: TAGS,
  summary: "Update a process",
  description:
    "Changes the fields sent, including active (deactivate or activate). Needs work_center:manage.",
  middleware: [
    processAccess,
    requireWorkspacePermission({ work_center: ["manage"] }),
    app,
  ] as const,
  request: {
    params: idParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateProcessBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated process", processSchema),
    400: errorResponse("An invalid field or work center"),
    403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
    404: errorResponse(PROCESS_NOT_FOUND),
    409: errorResponse("The name is taken"),
  },
});

const deleteProcessRoute = createRoute({
  method: "delete",
  operationId: "deleteProcess",
  path: "/processes/{id}",
  tags: TAGS,
  summary: "Delete a process",
  description:
    "Deletes the process and its work-center links. A process a routing uses answers 409: deactivate it instead. Needs work_center:manage.",
  middleware: [
    processAccess,
    requireWorkspacePermission({ work_center: ["manage"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The deleted process's id", deletedSchema),
    403: errorResponse(`Missing work_center:manage, or ${APP_OFF}`),
    404: errorResponse(PROCESS_NOT_FOUND),
    409: errorResponse(PROCESS_IN_USE),
  },
});

const workCenterRoutes = apiRouter<Variables>()
  .openapi(listWorkCentersRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await listWorkCenters(workspaceId, c.req.valid("query")),
      200,
    );
  })
  .openapi(createWorkCenterRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await createWorkCenter(workspaceId, c.get("userId"), c.req.valid("json")),
      200,
    );
  })
  .openapi(exportWorkCentersRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const date = new Date().toISOString().slice(0, 10);
    return new Response(await exportWorkCentersCsv(workspaceId), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="work-centers-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(importWorkCentersRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    return c.json(
      await importWorkCenters({
        workspaceId,
        userId: c.get("userId"),
        csv: body.csv,
        dryRun: body.dryRun ?? false,
      }),
      200,
    );
  })
  .openapi(getWorkCenterRoute, async (c) =>
    c.json(await shapeWorkCenter(c.get("workCenter")), 200),
  )
  .openapi(updateWorkCenterRoute, async (c) =>
    c.json(
      await updateWorkCenter(
        c.get("workCenter"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(activateWorkCenterRoute, async (c) =>
    c.json(
      await setWorkCenterActive(c.get("workCenter"), c.get("userId"), true),
      200,
    ),
  )
  .openapi(deactivateWorkCenterRoute, async (c) =>
    c.json(
      await setWorkCenterActive(c.get("workCenter"), c.get("userId"), false),
      200,
    ),
  )
  .openapi(deleteWorkCenterRoute, async (c) =>
    c.json(await deleteWorkCenter(c.get("workCenter"), c.get("userId")), 200),
  )
  .openapi(listProcessesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await listProcesses(workspaceId), 200);
  })
  .openapi(createProcessRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await createProcess(workspaceId, c.get("userId"), c.req.valid("json")),
      200,
    );
  })
  .openapi(updateProcessRoute, async (c) =>
    c.json(
      await updateProcess(
        c.get("process"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteProcessRoute, async (c) =>
    c.json(await deleteProcess(c.get("process"), c.get("userId")), 200),
  );

export default workCenterRoutes;
