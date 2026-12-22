import { ITEMS_APP_KEY } from "../item-method/types";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireProductionApp } from "../production/platform";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { taskAccess } from "../work-instruction/access";
import { requireWorkspaceApp } from "../workspace-app/gate";
import { operationAccess, projectAccess, workOrderAccess } from "./access";
import {
  bulkReleaseSchema,
  checkResultSchema,
  createdOrderSchema,
  createdSeriesSchema,
  madePartsSchema,
  operationRefSchema,
  orderListSchema,
  orderSchema,
  reasonListSchema,
  reasonSchema,
  savedMethodSchema,
  settingsSchema,
  statusColumnsSchema,
  taskOrderSchema,
} from "./response";
import {
  actionBody,
  addOperationBody,
  bulkReleaseBody,
  cancelBody,
  checkQuery,
  completeBody,
  createOrderBody,
  createReasonBody,
  createSeriesBody,
  deleteOrderQuery,
  duplicateBody,
  listOrdersQuery,
  operationParam,
  orderParam,
  pauseBody,
  projectParam,
  reasonParam,
  reasonsQuery,
  reworkBody,
  saveMethodBody,
  sortOperationsBody,
  statusColumnsBody,
  taskParam,
  updateOperationBody,
  updateOrderBody,
  updateReasonBody,
  updateSettingsBody,
  workspaceParam,
} from "./schema";

// The routes of work orders, mounted under /production. Every one needs the
// Production app on and a permission; an order of a project the caller
// can't see answers 404.

const TAGS = ["Production"];

type Permission = Record<string, string[]>;
const workspace = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireProductionApp(),
];
const onOrder = (permission: Permission) => [
  workOrderAccess(),
  requireWorkspacePermission(permission),
  requireProductionApp(),
];
const onOperation = [
  operationAccess(),
  requireWorkspacePermission({ work_order: ["update"] }),
  requireProductionApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Production app is off in this workspace`,
  );
const gone = errorResponse(
  "Unknown work order, or one in a project you can't see",
);
const operationGone = errorResponse(
  "Unknown operation, or one of an order in a project you can't see",
);
const invalid = errorResponse("An invalid field");
const notNow = errorResponse(
  "The order's status doesn't allow this now (code STATUS_CONFLICT, with the actions it allows), or something that happened already stands in the way",
);
const refused = errorResponse("A rule blocks the write; nothing was written");
const order200 = jsonResponse("The order", orderSchema);
const created = jsonResponse("The new order", createdOrderSchema);

// --- reads ---------------------------------------------------------------

export const listRoute = createRoute({
  method: "get",
  operationId: "listWorkOrders",
  path: "/{workspaceId}/orders",
  tags: TAGS,
  summary: "List work orders",
  description:
    "Work orders of the projects you can see, newest first. Filters: text, status (also open and late), priority, item, project, site, work center, parent order and due date. Needs work_order:read.",
  middleware: workspace({ work_order: ["read"] }),
  request: { params: workspaceParam, query: listOrdersQuery },
  responses: {
    200: jsonResponse("A page of orders", orderListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("work_order:read"),
  },
});

export const taskOrderRoute = createRoute({
  method: "get",
  operationId: "getTaskWorkOrder",
  path: "/{workspaceId}/tasks/{taskId}/order",
  tags: TAGS,
  summary: "Get a task's work order",
  description:
    "The work order whose card the task is, or null. Needs work_order:read.",
  middleware: [
    taskAccess(),
    requireWorkspacePermission({ work_order: ["read"] }),
    requireProductionApp(),
  ],
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The order, or null", taskOrderSchema),
    403: denied("work_order:read"),
    404: errorResponse("No such task, or one you can't see"),
  },
});

export const getRoute = createRoute({
  method: "get",
  operationId: "getWorkOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Get a work order",
  description:
    "One work order with its operations, its task, the orders above and below it, and the actions you may take now. Material, finished goods and costs have routes of their own. Needs work_order:read.",
  middleware: onOrder({ work_order: ["read"] }),
  request: { params: orderParam },
  responses: { 200: order200, 403: denied("work_order:read"), 404: gone },
});

export const checkRoute = createRoute({
  method: "get",
  operationId: "checkWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/check",
  tags: TAGS,
  summary: "Check a work order before an action",
  description:
    "What releasing, completing, closing or cancelling would ask or refuse, without writing anything. Needs work_order:read.",
  middleware: onOrder({ work_order: ["read"] }),
  request: { params: orderParam, query: checkQuery },
  responses: {
    200: jsonResponse(
      "The problems; empty when there are none",
      checkResultSchema,
    ),
    403: denied("work_order:read"),
    404: gone,
    409: notNow,
  },
});

export const madePartsRoute = createRoute({
  method: "get",
  operationId: "getWorkOrderMadeParts",
  path: "/{workspaceId}/orders/{orderId}/made-parts",
  tags: TAGS,
  summary: "List the parts an order needs that are made here",
  description:
    "Each made part of the order with how much it needs, how much is on orders made for it and how much is missing. Create the missing ones with parentWorkOrderId. Needs work_order:read.",
  middleware: onOrder({ work_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The made parts", madePartsSchema),
    403: denied("work_order:read"),
    404: gone,
  },
});

// --- create --------------------------------------------------------------

export const createOrderRoute = createRoute({
  method: "post",
  operationId: "createWorkOrder",
  path: "/{workspaceId}/orders",
  tags: TAGS,
  summary: "Create a work order",
  description:
    "A draft for one item, with the item's active method copied onto it and a task in the project, or with an existing task as its card. Needs work_order:create, and task:create in the project (task:update for an existing task).",
  middleware: workspace({ work_order: ["create"] }),
  request: { params: workspaceParam, body: json(createOrderBody) },
  responses: {
    200: created,
    400: invalid,
    403: denied("work_order:create or task:create"),
    404: errorResponse("Unknown project, task or parent order"),
    409: errorResponse("The task already has a work order"),
    422: errorResponse("The item can't be made, or no project was chosen"),
  },
});

export const createSeriesRoute = createRoute({
  method: "post",
  operationId: "createWorkOrderSeries",
  path: "/{workspaceId}/orders/series",
  tags: TAGS,
  summary: "Create a series of work orders",
  description:
    "Splits a total into drafts of one size, with a due date each; the last one takes the rest. All of them are made, or none. At most 100 orders. Needs work_order:create and task:create in the project.",
  middleware: workspace({ work_order: ["create"] }),
  request: { params: workspaceParam, body: json(createSeriesBody) },
  responses: {
    200: jsonResponse("The new orders", createdSeriesSchema),
    400: invalid,
    403: denied("work_order:create or task:create"),
    404: errorResponse("Unknown project"),
    422: errorResponse("Too many orders, or the item can't be made"),
  },
});

export const duplicateRoute = createRoute({
  method: "post",
  operationId: "duplicateWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/duplicate",
  tags: TAGS,
  summary: "Duplicate a work order",
  description:
    "A new draft for the same item in the same project, with the item's method as it is now. Needs work_order:create and task:create in the project.",
  middleware: onOrder({ work_order: ["create"], task: ["create"] }),
  request: { params: orderParam, body: json(duplicateBody) },
  responses: {
    200: created,
    400: invalid,
    403: denied("work_order:create or task:create"),
    404: gone,
    422: refused,
  },
});

// --- edit ----------------------------------------------------------------

export const updateRoute = createRoute({
  method: "patch",
  operationId: "updateWorkOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Update a work order",
  description:
    "Changes the quantity, dates, priority, site or texts of an order that is not finished. The quantity can't go below what is finished; the site can't change once stock moved. The task's priority and dates follow. Needs work_order:update.",
  middleware: onOrder({ work_order: ["update"] }),
  request: { params: orderParam, body: json(updateOrderBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("work_order:update"),
    404: gone,
    409: notNow,
    422: refused,
  },
});

export const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkOrder",
  path: "/{workspaceId}/orders/{orderId}",
  tags: TAGS,
  summary: "Delete a draft work order",
  description:
    "Only a draft can be deleted; cancel any other order. Its task stays, or goes to the trash with task=trash (needs task:delete). Needs work_order:update.",
  middleware: onOrder({ work_order: ["update"] }),
  request: { params: orderParam, query: deleteOrderQuery },
  responses: {
    204: { description: "Deleted" },
    403: denied("work_order:update"),
    404: gone,
    409: notNow,
  },
});

export const copyMethodRoute = createRoute({
  method: "post",
  operationId: "copyWorkOrderMethod",
  path: "/{workspaceId}/orders/{orderId}/copy-method",
  tags: TAGS,
  summary: "Copy the item's method again",
  description:
    "Replaces the operations and materials of a draft with the item's active method. What was changed on the order by hand is lost. Needs work_order:update.",
  middleware: onOrder({ work_order: ["update"] }),
  request: { params: orderParam },
  responses: {
    200: order200,
    403: denied("work_order:update"),
    404: gone,
    409: notNow,
    422: refused,
  },
});

export const saveMethodRoute = createRoute({
  method: "post",
  operationId: "saveWorkOrderMethod",
  path: "/{workspaceId}/orders/{orderId}/save-method",
  tags: TAGS,
  summary: "Save the order's method to its item as a new draft",
  description:
    "Writes the order's operations and materials back to its item as the next draft version of the method. The draft starts as a copy of the version the order came from (steps, tools, parameters and kits stay), then takes the order's changes: changed, added and removed operations and materials. Rework operations stay with the order. The draft is never activated by this; releasing it is a separate step. Needs work_order:read, item:read and item_method:update, and the Items app on. Warnings of the method's checks answer 409 until they are acknowledged.",
  middleware: [
    ...onOrder({
      work_order: ["read"],
      item: ["read"],
      item_method: ["read", "update"],
    }),
    requireWorkspaceApp(ITEMS_APP_KEY),
  ],
  request: { params: orderParam, body: json(saveMethodBody) },
  responses: {
    200: jsonResponse("The new draft", savedMethodSchema),
    400: invalid,
    403: denied("work_order:read, item:read or item_method:update"),
    404: gone,
    ...preflightResponses,
    422: refused,
  },
});

// --- status --------------------------------------------------------------

/** What the routes that move an order have in common. */
const moving = <Schema>(permission: string, body: Schema) => ({
  middleware: onOrder({ work_order: [permission] }),
  request: { params: orderParam, body: json(body) },
  responses: {
    200: order200,
    400: invalid,
    403: denied(`work_order:${permission}`),
    404: gone,
    ...preflightResponses,
  },
});

export const releaseRoute = createRoute({
  method: "post",
  operationId: "releaseWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/release",
  tags: TAGS,
  summary: "Release a work order",
  description:
    "Puts a draft on the floor: its operations can start and material can be issued. Work instructions are taken as they are published now, and serial or batch numbers are made for a tracked item. Missing material is a warning. Needs work_order:release.",
  ...moving("release", actionBody),
});

export const pauseRoute = createRoute({
  method: "post",
  operationId: "pauseWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/pause",
  tags: TAGS,
  summary: "Pause a work order",
  description:
    "Stops every timer on the order, with a reason when there is one. Nothing can be started or reported until it goes on. Needs work_order:update.",
  ...moving("update", pauseBody),
});

export const resumeRoute = createRoute({
  method: "post",
  operationId: "resumeWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/resume",
  tags: TAGS,
  summary: "Resume a paused work order",
  description:
    "The order goes back to what it was before the pause. Needs work_order:update.",
  ...moving("update", actionBody),
});

export const completeRoute = createRoute({
  method: "post",
  operationId: "completeWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/complete",
  tags: TAGS,
  summary: "Complete a work order",
  description:
    "Reports `quantity` good pieces at the last operation when given, finishes what is open and receives what was made. Fewer pieces than ordered warn or block, by the settings. overrideReason passes unfinished checks and needs work_order:update too. Needs work_order:complete.",
  ...moving("complete", completeBody),
});

export const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/reopen",
  tags: TAGS,
  summary: "Reopen a completed work order",
  description:
    "More can be reported again. Finished goods that were received stay received. Needs work_order:complete.",
  ...moving("complete", actionBody),
});

export const closeRoute = createRoute({
  method: "post",
  operationId: "closeWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/close",
  tags: TAGS,
  summary: "Close a completed work order",
  description:
    "Settles the order for good; nothing can be added after that. The settings may ask for a confirmed production record first. Needs work_order:close.",
  ...moving("close", actionBody),
});

export const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/cancel",
  tags: TAGS,
  summary: "Cancel a work order",
  description:
    "Stops the order for good. Material that is still out and cost that is written off are warnings. Needs work_order:cancel.",
  ...moving("cancel", cancelBody),
});

export const bulkReleaseRoute = createRoute({
  method: "post",
  operationId: "releaseWorkOrders",
  path: "/{workspaceId}/orders/release",
  tags: TAGS,
  summary: "Release several work orders",
  description:
    "Releases each order on its own and answers with what happened to each. One that can't be released holds nobody up. Needs work_order:release.",
  middleware: workspace({ work_order: ["release"] }),
  request: { params: workspaceParam, body: json(bulkReleaseBody) },
  responses: {
    200: jsonResponse("One result per order", bulkReleaseSchema),
    400: invalid,
    403: denied("work_order:release"),
  },
});

// --- operations ----------------------------------------------------------

export const addOperationRoute = createRoute({
  method: "post",
  operationId: "addWorkOrderOperation",
  path: "/{workspaceId}/orders/{orderId}/operations",
  tags: TAGS,
  summary: "Add an operation to a work order",
  description:
    "Adds it at the end of an order that is not finished. Left out, dependsOn is the operations that were last. Needs work_order:update.",
  middleware: onOrder({ work_order: ["update"] }),
  request: { params: orderParam, body: json(addOperationBody) },
  responses: {
    201: jsonResponse("The new operation", operationRefSchema),
    400: invalid,
    403: denied("work_order:update"),
    404: gone,
    409: notNow,
    422: refused,
  },
});

export const sortOperationsRoute = createRoute({
  method: "put",
  operationId: "sortWorkOrderOperations",
  path: "/{workspaceId}/orders/{orderId}/operations/order",
  tags: TAGS,
  summary: "Put an order's operations in another order",
  description:
    "Operations that run one after the other follow the new order; dependencies set by hand stay. Needs work_order:update.",
  middleware: onOrder({ work_order: ["update"] }),
  request: { params: orderParam, body: json(sortOperationsBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("work_order:update"),
    404: gone,
    409: notNow,
    422: refused,
  },
});

export const updateOperationRoute = createRoute({
  method: "patch",
  operationId: "updateWorkOrderOperation",
  path: "/{workspaceId}/operations/{operationId}",
  tags: TAGS,
  summary: "Update an operation of a work order",
  description:
    "Changes the order's own copy, never the item's routing. steps, tools, parameters and dependsOn replace the whole list. A finished operation has to be opened first. Needs work_order:update.",
  middleware: onOperation,
  request: { params: operationParam, body: json(updateOperationBody) },
  responses: {
    200: order200,
    400: invalid,
    403: denied("work_order:update"),
    404: operationGone,
    409: notNow,
    422: refused,
  },
});

export const deleteOperationRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkOrderOperation",
  path: "/{workspaceId}/operations/{operationId}",
  tags: TAGS,
  summary: "Remove an operation from a work order",
  description:
    "Only one that nobody worked at. The operations after it wait for the ones before it. Needs work_order:update.",
  middleware: onOperation,
  request: { params: operationParam },
  responses: {
    200: order200,
    403: denied("work_order:update"),
    404: operationGone,
    409: notNow,
  },
});

export const reworkRoute = createRoute({
  method: "post",
  operationId: "sendBackWorkOrderPieces",
  path: "/{workspaceId}/operations/{operationId}/send-back",
  tags: TAGS,
  summary: "Send pieces back for rework",
  description:
    "Adds an operation that redoes this many pieces. They are reported here as rework when nobody did that yet, and what the new operation finishes counts here. Needs work_order:update.",
  middleware: onOperation,
  request: { params: operationParam, body: json(reworkBody) },
  responses: {
    201: jsonResponse("The new operation", operationRefSchema),
    400: invalid,
    403: denied("work_order:update"),
    404: operationGone,
    ...preflightResponses,
  },
});

// --- settings ------------------------------------------------------------

const SETTINGS = { workspace: ["manage_settings"] };
const COLUMN_SETTINGS = [
  projectAccess(),
  requireWorkspacePermission(SETTINGS),
  requireProductionApp(),
];

export const settingsRoute = createRoute({
  method: "get",
  operationId: "getProductionSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the Production settings",
  description:
    "How strict the floor is, and where new orders go. Needs work_order:read.",
  middleware: workspace({ work_order: ["read"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    403: denied("work_order:read"),
  },
});

export const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateProductionSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Update the Production settings",
  description: "Only the fields sent change. Needs workspace:manage_settings.",
  middleware: workspace(SETTINGS),
  request: { params: workspaceParam, body: json(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: errorResponse("Unknown project"),
  },
});

export const statusColumnsRoute = createRoute({
  method: "get",
  operationId: "getProductionStatusColumns",
  path: "/{workspaceId}/settings/columns/{projectId}",
  tags: TAGS,
  summary: "Get where an order's task goes in a project",
  description:
    "The board column for each status of a work order: the chosen one, and the usual one when none is chosen. Needs workspace:manage_settings.",
  middleware: COLUMN_SETTINGS,
  request: { params: projectParam },
  responses: {
    200: jsonResponse("The columns", statusColumnsSchema),
    403: denied("workspace:manage_settings"),
    404: errorResponse("Unknown project"),
  },
});

export const updateStatusColumnsRoute = createRoute({
  method: "put",
  operationId: "updateProductionStatusColumns",
  path: "/{workspaceId}/settings/columns/{projectId}",
  tags: TAGS,
  summary: "Choose where an order's task goes in a project",
  description:
    "Only the statuses sent change; null goes back to the usual column. A column that asks for an approval can't be chosen. Needs workspace:manage_settings.",
  middleware: COLUMN_SETTINGS,
  request: { params: projectParam, body: json(statusColumnsBody) },
  responses: {
    200: jsonResponse("The columns", statusColumnsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: errorResponse("Unknown project"),
    422: refused,
  },
});

export const reasonsRoute = createRoute({
  method: "get",
  operationId: "listProductionReasons",
  path: "/{workspaceId}/reasons",
  tags: TAGS,
  summary: "List the reasons for scrap and rework",
  description: "In the order people set. Needs work_order:read.",
  middleware: workspace({ work_order: ["read"] }),
  request: { params: workspaceParam, query: reasonsQuery },
  responses: {
    200: jsonResponse("The reasons", reasonListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("work_order:read"),
  },
});

const taken = errorResponse("There is already a reason with this name");

export const createReasonRoute = createRoute({
  method: "post",
  operationId: "createProductionReason",
  path: "/{workspaceId}/reasons",
  tags: TAGS,
  summary: "Add a reason for scrap or rework",
  description: "Needs workspace:manage_settings.",
  middleware: workspace(SETTINGS),
  request: { params: workspaceParam, body: json(createReasonBody) },
  responses: {
    201: jsonResponse("The new reason", reasonSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    409: taken,
    422: errorResponse("Too many reasons"),
  },
});

export const updateReasonRoute = createRoute({
  method: "patch",
  operationId: "updateProductionReason",
  path: "/{workspaceId}/reasons/{reasonId}",
  tags: TAGS,
  summary: "Rename, move or switch off a reason",
  description: "Needs workspace:manage_settings.",
  middleware: workspace(SETTINGS),
  request: { params: reasonParam, body: json(updateReasonBody) },
  responses: {
    200: jsonResponse("The reason", reasonSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
    404: errorResponse("Unknown reason"),
    409: taken,
  },
});

export const deleteReasonRoute = createRoute({
  method: "delete",
  operationId: "deleteProductionReason",
  path: "/{workspaceId}/reasons/{reasonId}",
  tags: TAGS,
  summary: "Delete a reason nobody used",
  description:
    "One that was used is switched off instead. Needs workspace:manage_settings.",
  middleware: workspace(SETTINGS),
  request: { params: reasonParam },
  responses: {
    204: { description: "Deleted" },
    403: denied("workspace:manage_settings"),
    404: errorResponse("Unknown reason"),
    409: errorResponse("The reason was used"),
  },
});
