import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { loadItem } from "../asset-register/service";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  PROJECT_NOT_FOUND,
  requestHiddenProjectIds,
} from "../project/visibility";
import { assertProjectPermission } from "../utils/project-permission-probe";
import {
  requireWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { recordAccess } from "./access";
import {
  createFailureMode,
  deleteFailureMode,
  FAILURE_MODE_NOT_FOUND,
  type FailureModeRow,
  getSettings,
  listFailureModes,
  loadFailureMode,
  updateFailureMode,
  updateSettings,
} from "./failure-modes";
import {
  maintenanceKpis,
  maintenanceScoreboard,
  maintenanceSummary,
} from "./kpis";
import {
  createOrder,
  deleteOrder,
  getOrder,
  listOrders,
  loadOrderAccess,
  ORDER_NOT_FOUND,
  type OrderRow,
  orderIdOfTask,
  updateOrder,
} from "./orders";
import { requireWorkspaceApp } from "./platform";
import {
  assetSummarySchema,
  deletedSchema,
  failureModeListSchema,
  failureModeSchema,
  kpiSchema,
  orderListSchema,
  orderSchema,
  scoreboardSchema,
  settingsSchema,
} from "./response";
import {
  assetIdParam,
  createFailureModeBody,
  createOrderBody,
  floorRequestBody,
  idParam,
  kpiQuery,
  listOrdersQuery,
  scoreboardQuery,
  taskIdParam,
  updateFailureModeBody,
  updateOrderBody,
  updateSettingsBody,
  workspaceIdParam,
} from "./schema";
import { MAINTENANCE_APP_KEY } from "./types";
import {
  loadWorkCenter,
  WORK_CENTER_NOT_FOUND,
  type WorkCenterRow,
} from "./work-centers";

// Maintenance orders, floor requests, failure modes, settings, KPIs and the
// scoreboard (tag "Maintenance"). Orders live in projects: lists hide orders
// in projects the caller can't see, and an order in a hidden project reads
// as missing. Every route needs the Maintenance app switched on.

const TAGS = ["Maintenance"];
const app = requireWorkspaceApp(MAINTENANCE_APP_KEY);
const APP_OFF = "The Maintenance app is off in this workspace";
const ASSET_NOT_FOUND = "Asset not found, or not in a workspace you can reach";

type Variables = BaseVariables & {
  workspaceId: string;
  projectId?: string;
  order: OrderRow & { projectId: string };
  failureMode: FailureModeRow;
  workCenter: WorkCenterRow;
  asset: { workspaceId: string; id: string };
};

const orderAccess = recordAccess("order", loadOrderAccess, ORDER_NOT_FOUND);
const failureModeAccess = recordAccess(
  "failureMode",
  loadFailureMode,
  FAILURE_MODE_NOT_FOUND,
);
const workCenterAccess = recordAccess(
  "workCenter",
  loadWorkCenter,
  WORK_CENTER_NOT_FOUND,
);
const assetAccess = recordAccess(
  "asset",
  async (id: string) => {
    const item = await loadItem(id);
    return item ? { id: item.id, workspaceId: item.workspaceId } : null;
  },
  ASSET_NOT_FOUND,
  "assetId",
);

async function rightsOf(c: Context) {
  const can = await workspacePermissionChecker(c);
  return {
    update: can({ maintenance: ["update"] }),
    delete: can({ maintenance: ["delete"] }),
  };
}

const listOrdersRoute = createRoute({
  method: "get",
  operationId: "listMaintenanceOrders",
  path: "/workspace/{workspaceId}/orders",
  tags: TAGS,
  summary: "List maintenance orders",
  description:
    "Newest first; active orders (not completed or cancelled) by default. Orders in projects the caller can't see are left out. Needs maintenance:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam, query: listOrdersQuery },
  responses: {
    200: jsonResponse("The orders", orderListSchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
  },
});

const createOrderRoute = createRoute({
  method: "post",
  operationId: "createMaintenanceOrder",
  path: "/orders",
  tags: TAGS,
  summary: "Raise a maintenance order",
  description:
    "Creates a task in the project and its maintenance record in one step. With impact down, its work centers are down from now until it is completed or cancelled. Needs maintenance:create and task:create in the project.",
  middleware: [
    workspaceAccess.fromProject("projectId", {
      notFoundMessage: "Project not found",
    }),
    requireWorkspacePermission({ maintenance: ["create"], task: ["create"] }),
    app,
  ] as const,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createOrderBody } },
    },
  },
  responses: {
    200: jsonResponse("The new order", orderSchema),
    400: errorResponse("An invalid field, work center, asset or failure mode"),
    403: errorResponse(
      `Missing maintenance:create or task:create, or ${APP_OFF}`,
    ),
    404: errorResponse("Project not found"),
  },
});

const floorRequestRoute = createRoute({
  method: "post",
  operationId: "createMaintenanceRequest",
  path: "/workspace/{workspaceId}/requests",
  tags: TAGS,
  summary: "Report a problem from the floor",
  description:
    "A short reactive order in the project the Maintenance settings name for requests. Raising it with impact down marks the work center down at once. Needs maintenance:create, and task:create in the request project.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["create"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: floorRequestBody } },
    },
  },
  responses: {
    200: jsonResponse("The new order", orderSchema),
    400: errorResponse("An invalid field, work center, asset or failure mode"),
    403: errorResponse(
      `Missing maintenance:create or task:create in the request project, or ${APP_OFF}`,
    ),
    404: errorResponse("The request project is out of the caller's reach"),
    409: errorResponse("No project is set for floor requests"),
  },
});

const getOrderRoute = createRoute({
  method: "get",
  operationId: "getMaintenanceOrder",
  path: "/orders/{id}",
  tags: TAGS,
  summary: "Get a maintenance order",
  description: "Needs maintenance:read.",
  middleware: [
    orderAccess,
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The order", orderSchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
    404: errorResponse(ORDER_NOT_FOUND),
  },
});

const getTaskOrderRoute = createRoute({
  method: "get",
  operationId: "getTaskMaintenanceOrder",
  path: "/task/{taskId}",
  tags: TAGS,
  summary: "Get a task's maintenance order",
  description:
    "The order whose task this is, or null when the task is not a maintenance order (most tasks are not, so this is an answer, not an error). Needs maintenance:read.",
  middleware: [
    workspaceAccess.fromTaskId(),
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse(
      "The order, or null when the task is not a maintenance order",
      orderSchema.nullable(),
    ),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
    404: errorResponse("Task not found"),
  },
});

const updateOrderRoute = createRoute({
  method: "patch",
  operationId: "updateMaintenanceOrder",
  path: "/orders/{id}",
  tags: TAGS,
  summary: "Update a maintenance order",
  description:
    "Changes the record's fields; title, priority, assignees and status are the task's. A completed or cancelled order accepts only its actual times and actual failure mode until its task is reopened. Needs maintenance:update.",
  middleware: [
    orderAccess,
    requireWorkspacePermission({ maintenance: ["update"] }),
    app,
  ] as const,
  request: {
    params: idParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateOrderBody } },
    },
  },
  responses: {
    200: jsonResponse("The updated order", orderSchema),
    400: errorResponse("An invalid field, work center, asset or failure mode"),
    403: errorResponse(`Missing maintenance:update, or ${APP_OFF}`),
    404: errorResponse(ORDER_NOT_FOUND),
    409: errorResponse("The order is closed"),
  },
});

const deleteOrderRoute = createRoute({
  method: "delete",
  operationId: "deleteMaintenanceOrder",
  path: "/orders/{id}",
  tags: TAGS,
  summary: "Delete a maintenance order",
  description:
    "Removes the maintenance record and keeps its task (trash the task to remove the work). Work centers it held down come back up. Needs maintenance:delete.",
  middleware: [
    orderAccess,
    requireWorkspacePermission({ maintenance: ["delete"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The deleted order's id", deletedSchema),
    403: errorResponse(`Missing maintenance:delete, or ${APP_OFF}`),
    404: errorResponse(ORDER_NOT_FOUND),
  },
});

const listFailureModesRoute = createRoute({
  method: "get",
  operationId: "listFailureModes",
  path: "/workspace/{workspaceId}/failure-modes",
  tags: TAGS,
  summary: "List failure modes",
  description: "Needs maintenance:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The failure modes", failureModeListSchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
  },
});

const createFailureModeRoute = createRoute({
  method: "post",
  operationId: "createFailureMode",
  path: "/workspace/{workspaceId}/failure-modes",
  tags: TAGS,
  summary: "Add a failure mode",
  description: "Needs maintenance:delete (managing the app's lists).",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["delete"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: createFailureModeBody } },
    },
  },
  responses: {
    200: jsonResponse("The new failure mode", failureModeSchema),
    403: errorResponse(`Missing maintenance:delete, or ${APP_OFF}`),
    409: errorResponse("The name is taken"),
  },
});

const updateFailureModeRoute = createRoute({
  method: "patch",
  operationId: "updateFailureMode",
  path: "/failure-modes/{id}",
  tags: TAGS,
  summary: "Update a failure mode",
  description:
    "Renames, retypes, deactivates or activates it. Needs maintenance:delete.",
  middleware: [
    failureModeAccess,
    requireWorkspacePermission({ maintenance: ["delete"] }),
    app,
  ] as const,
  request: {
    params: idParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateFailureModeBody } },
    },
  },
  responses: {
    200: jsonResponse("The failure mode", failureModeSchema),
    403: errorResponse(`Missing maintenance:delete, or ${APP_OFF}`),
    404: errorResponse(FAILURE_MODE_NOT_FOUND),
    409: errorResponse("The name is taken"),
  },
});

const deleteFailureModeRoute = createRoute({
  method: "delete",
  operationId: "deleteFailureMode",
  path: "/failure-modes/{id}",
  tags: TAGS,
  summary: "Delete a failure mode",
  description:
    "Only while no order records it; otherwise 409 (deactivate it instead). Needs maintenance:delete.",
  middleware: [
    failureModeAccess,
    requireWorkspacePermission({ maintenance: ["delete"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The deleted failure mode's id", deletedSchema),
    403: errorResponse(`Missing maintenance:delete, or ${APP_OFF}`),
    404: errorResponse(FAILURE_MODE_NOT_FOUND),
    409: errorResponse("Orders record it"),
  },
});

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getMaintenanceSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the Maintenance settings",
  description:
    "The request project is null for a caller who can't see it. Needs maintenance:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
  },
});

const updateSettingsRoute = createRoute({
  method: "put",
  operationId: "updateMaintenanceSettings",
  path: "/workspace/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update the Maintenance settings",
  description:
    "The project floor requests create their orders in (null turns floor requests off). Needs maintenance:delete.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["delete"] }),
    app,
  ] as const,
  request: {
    params: workspaceIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateSettingsBody } },
    },
  },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    400: errorResponse("Project not found in this workspace"),
    403: errorResponse(`Missing maintenance:delete, or ${APP_OFF}`),
  },
});

const kpiRoute = createRoute({
  method: "get",
  operationId: "getMaintenanceKpis",
  path: "/workspace/{workspaceId}/kpis",
  tags: TAGS,
  summary: "Get maintenance KPIs",
  description:
    "Mean time to repair, failure counts, worst work centers and assets, failure modes, the preventive backlog and open orders, with the period before to compare. Counts only, never costs. Needs maintenance:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam, query: kpiQuery },
  responses: {
    200: jsonResponse("The KPIs", kpiSchema),
    400: errorResponse("A day out of range, or a period over 2 years"),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
  },
});

const scoreboardRoute = createRoute({
  method: "get",
  operationId: "getMaintenanceScoreboard",
  path: "/workspace/{workspaceId}/scoreboard",
  tags: TAGS,
  summary: "Get the maintenance scoreboard",
  description:
    "Per active work center: down now, overdue, due today and due soon preventive work, unplanned orders of the last 30 days and the last completion. For wall displays. Needs maintenance:read.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: workspaceIdParam, query: scoreboardQuery },
  responses: {
    200: jsonResponse("The scoreboard", scoreboardSchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
  },
});

const workCenterSummaryRoute = createRoute({
  method: "get",
  operationId: "getWorkCenterMaintenanceSummary",
  path: "/work-centers/{id}/summary",
  tags: TAGS,
  summary: "Get a work center's maintenance summary",
  description:
    "Down now, open orders, the next planned occurrence and MTTR over 90 days. Needs maintenance:read.",
  middleware: [
    workCenterAccess,
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: idParam },
  responses: {
    200: jsonResponse("The summary", assetSummarySchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
    404: errorResponse(WORK_CENTER_NOT_FOUND),
  },
});

const assetSummaryRoute = createRoute({
  method: "get",
  operationId: "getAssetMaintenanceSummary",
  path: "/assets/{assetId}/summary",
  tags: TAGS,
  summary: "Get an asset's maintenance summary",
  description:
    "For the asset page: down now, its work center, open orders, the next planned occurrence and MTTR over 90 days. Needs maintenance:read.",
  middleware: [
    assetAccess,
    requireWorkspacePermission({ maintenance: ["read"] }),
    app,
  ] as const,
  request: { params: assetIdParam },
  responses: {
    200: jsonResponse("The summary", assetSummarySchema),
    403: errorResponse(`Missing maintenance:read, or ${APP_OFF}`),
    404: errorResponse(ASSET_NOT_FOUND),
  },
});

const orderRoutes = apiRouter<Variables>()
  .openapi(listOrdersRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const [hidden, rights] = await Promise.all([
      requestHiddenProjectIds(c),
      rightsOf(c),
    ]);
    return c.json(
      await listOrders(workspaceId, c.req.valid("query"), hidden, rights),
      200,
    );
  })
  .openapi(createOrderRoute, async (c) => {
    const { projectId, ...input } = c.req.valid("json");
    const order = await createOrder({
      workspaceId: c.get("workspaceId"),
      projectId,
      userId: c.get("userId"),
      input,
    });
    return c.json(await getOrder(order.id, await rightsOf(c)), 200);
  })
  .openapi(floorRequestRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const settings = await getSettings(workspaceId);
    if (!settings.requestProjectId) {
      throw new HTTPException(409, {
        message:
          "Floor requests are off. Pick a project for them in the Maintenance settings.",
      });
    }
    // The order is a task in that project: the caller must see it and may
    // create tasks there (a restricted project's role ceiling applies).
    await assertProjectPermission(
      c,
      settings.requestProjectId,
      { task: ["create"] },
      {
        notFound: "Project not found",
        forbidden: "Missing task:create permission in the request project",
      },
    );
    const body = c.req.valid("json");
    const order = await createOrder({
      workspaceId,
      projectId: settings.requestProjectId,
      userId: c.get("userId"),
      input: {
        ...body,
        source: "reactive",
        severity: "support_required",
      },
      fromFloor: true,
    });
    return c.json(await getOrder(order.id, await rightsOf(c)), 200);
  })
  .openapi(getOrderRoute, async (c) =>
    c.json(await getOrder(c.get("order").id, await rightsOf(c)), 200),
  )
  .openapi(getTaskOrderRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const id = await orderIdOfTask(taskId);
    if (!id) return c.json(null, 200);
    return c.json(await getOrder(id, await rightsOf(c)), 200);
  })
  .openapi(updateOrderRoute, async (c) => {
    const order = c.get("order");
    await updateOrder(order, c.get("userId"), c.req.valid("json"));
    return c.json(await getOrder(order.id, await rightsOf(c)), 200);
  })
  .openapi(deleteOrderRoute, async (c) =>
    c.json(await deleteOrder(c.get("order"), c.get("userId")), 200),
  )
  .openapi(listFailureModesRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(await listFailureModes(workspaceId), 200);
  })
  .openapi(createFailureModeRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await createFailureMode(
        workspaceId,
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    );
  })
  .openapi(updateFailureModeRoute, async (c) =>
    c.json(
      await updateFailureMode(
        c.get("failureMode"),
        c.get("userId"),
        c.req.valid("json"),
      ),
      200,
    ),
  )
  .openapi(deleteFailureModeRoute, async (c) =>
    c.json(await deleteFailureMode(c.get("failureMode"), c.get("userId")), 200),
  )
  .openapi(getSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const settings = await getSettings(workspaceId);
    // A project the caller can't see stays unnamed; for them reports are off.
    const hidden = await requestHiddenProjectIds(c);
    return c.json(
      settings.requestProjectId && hidden.includes(settings.requestProjectId)
        ? { requestProjectId: null, requestProjectName: null }
        : settings,
      200,
    );
  })
  .openapi(updateSettingsRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const input = c.req.valid("json");
    const hidden = await requestHiddenProjectIds(c);
    if (input.requestProjectId && hidden.includes(input.requestProjectId)) {
      throw new HTTPException(400, { message: PROJECT_NOT_FOUND });
    }
    return c.json(
      await updateSettings(workspaceId, c.get("userId"), input),
      200,
    );
  })
  .openapi(kpiRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await maintenanceKpis(
        workspaceId,
        c.req.valid("query"),
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(scoreboardRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    return c.json(
      await maintenanceScoreboard(
        workspaceId,
        c.req.valid("query"),
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(workCenterSummaryRoute, async (c) => {
    const workCenter = c.get("workCenter");
    return c.json(
      await maintenanceSummary(
        workCenter.workspaceId,
        { workCenterId: workCenter.id },
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  })
  .openapi(assetSummaryRoute, async (c) => {
    const asset = c.get("asset");
    return c.json(
      await maintenanceSummary(
        asset.workspaceId,
        { assetId: asset.id },
        await requestHiddenProjectIds(c),
      ),
      200,
    );
  });

export default orderRoutes;
