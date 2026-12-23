import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { requirePlanningApp } from "./platform";
import {
  actionsSchema,
  applyResultSchema,
  buildSchema,
  cellSchema,
  convertResultSchema,
  decideResultSchema,
  deliverySchema,
  forecastImportSchema,
  forecastSchema,
  gridSchema,
  itemPlanningSchema,
  outboundSchema,
  plannedOrdersSchema,
  runSchema,
  runsSchema,
  settingsSchema,
} from "./response";
import {
  actionsQuery,
  applyActionsBody,
  buildQuery,
  cellQuery,
  convertBody,
  decideActionsBody,
  deliveryQuery,
  forecastQuery,
  gridQuery,
  importForecastBody,
  itemParam,
  itemSiteParam,
  outboundQuery,
  plannedParam,
  plannedQuery,
  saveForecastBody,
  updateItemPlanningBody,
  updatePlannedBody,
  updateSettingsBody,
  workspaceParam,
} from "./schema";

// Planning, mounted under /planning. A run only suggests: real orders are
// made by people, through Production's and Purchasing's own functions.

const TAGS = ["Planning"];

type Permission = Record<string, string[]>;
const READ: Permission = { planning: ["read"] };
const UPDATE: Permission = { planning: ["update"] };
const APPLY: Permission = { planning: ["apply"] };

const workspace = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requirePlanningApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Planning app is off in this workspace`,
  );
const invalid = errorResponse("An invalid field");
const notFound = (what: string) => errorResponse(`Unknown ${what}`);

// --- settings ------------------------------------------------------------

export const settingsRoute = createRoute({
  method: "get",
  operationId: "getPlanningSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the planning settings",
  description:
    "How far a run looks ahead and what it leaves alone. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    403: denied("planning:read"),
  },
});

export const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updatePlanningSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the planning settings",
  description:
    "Only the fields sent change. The next run uses them. Needs planning:update.",
  middleware: workspace(UPDATE),
  request: { params: workspaceParam, body: json(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    400: invalid,
    403: denied("planning:update"),
  },
});

export const itemPlanningRoute = createRoute({
  method: "get",
  operationId: "getItemPlanning",
  path: "/{workspaceId}/items/{itemId}/sites/{siteId}",
  tags: TAGS,
  summary: "Get how an item is planned at a site",
  description:
    "Its reorder policy and safety stock, with Inventory's reorder point, maximum, reorder quantity and lead time. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: itemSiteParam },
  responses: {
    200: jsonResponse("The item's planning", itemPlanningSchema),
    403: denied("planning:read"),
    404: notFound("item or site"),
  },
});

export const updateItemPlanningRoute = createRoute({
  method: "patch",
  operationId: "updateItemPlanning",
  path: "/{workspaceId}/items/{itemId}/sites/{siteId}",
  tags: TAGS,
  summary: "Change how an item is planned at a site",
  description:
    "Only the fields sent change. The reorder point, maximum, reorder quantity and lead time are Inventory's and change there. Needs planning:update.",
  middleware: workspace(UPDATE),
  request: { params: itemSiteParam, body: json(updateItemPlanningBody) },
  responses: {
    200: jsonResponse("The item's planning", itemPlanningSchema),
    400: invalid,
    403: denied("planning:update"),
    404: notFound("item or site"),
  },
});

// --- runs ----------------------------------------------------------------

export const runsRoute = createRoute({
  method: "get",
  operationId: "listPlanningRuns",
  path: "/{workspaceId}/runs",
  tags: TAGS,
  summary: "List the latest planning runs",
  description: "Newest first, the last 30. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The runs", runsSchema),
    403: denied("planning:read"),
  },
});

export const startRunRoute = createRoute({
  method: "post",
  operationId: "runPlanning",
  path: "/{workspaceId}/runs",
  tags: TAGS,
  summary: "Run planning now",
  description:
    "Plans every item and site and saves planned orders and worklist lines. One run at a time: while one is going this answers 409. Needs planning:run.",
  middleware: workspace({ planning: ["run"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The run", runSchema),
    403: denied("planning:run"),
    409: errorResponse("Another run is going on"),
  },
});

// --- the worklist --------------------------------------------------------

export const actionsRoute = createRoute({
  method: "get",
  operationId: "listPlanningActions",
  path: "/{workspaceId}/actions",
  tags: TAGS,
  summary: "List the planning worklist",
  description:
    "What to order, make, expedite, defer or cancel, and why. Open lines by default. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam, query: actionsQuery },
  responses: {
    200: jsonResponse("The worklist", actionsSchema),
    400: invalid,
    403: denied("planning:read"),
  },
});

export const applyActionsRoute = createRoute({
  method: "post",
  operationId: "applyPlanningActions",
  path: "/{workspaceId}/actions/apply",
  tags: TAGS,
  summary: "Apply worklist lines",
  description:
    "Each line on its own, with a reason when it is refused: order and make create a draft purchase or work order (with purchase_order:create, or work_order:create and task:create in the project for new orders), moves change the planned order or work order (work_order:update in its project). Lines about orders in projects you can't see are not found. Needs planning:apply.",
  middleware: workspace(APPLY),
  request: { params: workspaceParam, body: json(applyActionsBody) },
  responses: {
    200: jsonResponse("What happened to each line", applyResultSchema),
    400: invalid,
    403: denied("planning:apply"),
  },
});

export const decideActionsRoute = createRoute({
  method: "post",
  operationId: "decidePlanningActions",
  path: "/{workspaceId}/actions/decide",
  tags: TAGS,
  summary: "Dismiss or reopen worklist lines",
  description:
    "A dismissed line stays dismissed across runs while its quantity and date stay the same. Needs planning:apply.",
  middleware: workspace(APPLY),
  request: { params: workspaceParam, body: json(decideActionsBody) },
  responses: {
    200: jsonResponse("How many lines changed", decideResultSchema),
    400: invalid,
    403: denied("planning:apply"),
  },
});

// --- planned orders ------------------------------------------------------

export const plannedRoute = createRoute({
  method: "get",
  operationId: "listPlannedOrders",
  path: "/{workspaceId}/planned-orders",
  tags: TAGS,
  summary: "List planned orders",
  description: "Planned and firm ones by default. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam, query: plannedQuery },
  responses: {
    200: jsonResponse("The planned orders", plannedOrdersSchema),
    400: invalid,
    403: denied("planning:read"),
  },
});

export const updatePlannedRoute = createRoute({
  method: "patch",
  operationId: "updatePlannedOrder",
  path: "/{workspaceId}/planned-orders/{plannedOrderId}",
  tags: TAGS,
  summary: "Change or firm a planned order",
  description:
    "A changed quantity, date or supplier firms it, so runs keep it. firm: false hands it back to the next run. Needs planning:update.",
  middleware: workspace(UPDATE),
  request: { params: plannedParam, body: json(updatePlannedBody) },
  responses: {
    200: jsonResponse("The planned orders", plannedOrdersSchema),
    400: invalid,
    403: denied("planning:update"),
    404: notFound("planned order"),
    409: errorResponse("It is already a real order"),
  },
});

export const deletePlannedRoute = createRoute({
  method: "delete",
  operationId: "deletePlannedOrder",
  path: "/{workspaceId}/planned-orders/{plannedOrderId}",
  tags: TAGS,
  summary: "Delete a planned order",
  description:
    "The next run may suggest it again if it is still needed. Needs planning:update.",
  middleware: workspace(UPDATE),
  request: { params: plannedParam },
  responses: {
    200: jsonResponse("The planned orders", plannedOrdersSchema),
    403: denied("planning:update"),
    404: notFound("planned order"),
    409: errorResponse("It is already a real order"),
  },
});

export const convertPlannedRoute = createRoute({
  method: "post",
  operationId: "convertPlannedOrders",
  path: "/{workspaceId}/planned-orders/convert",
  tags: TAGS,
  summary: "Turn planned orders into real ones",
  description:
    "Made items become draft work orders (work_order:create and task:create in the project for new orders); bought items one draft purchase order per supplier and site (purchase_order:create). Each answers on its own, with a reason when it is refused. Needs planning:apply.",
  middleware: workspace(APPLY),
  request: { params: workspaceParam, body: json(convertBody) },
  responses: {
    200: jsonResponse("What happened to each", convertResultSchema),
    400: invalid,
    403: denied("planning:apply"),
  },
});

// --- grids ---------------------------------------------------------------

export const gridRoute = createRoute({
  method: "get",
  operationId: "getPlanningGrid",
  path: "/{workspaceId}/grid",
  tags: TAGS,
  summary: "Get the production or purchasing grid",
  description:
    "Per item and site, week by week: needed, coming, planned and projected stock. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam, query: gridQuery },
  responses: {
    200: jsonResponse("The grid", gridSchema),
    400: invalid,
    403: denied("planning:read"),
  },
});

export const cellRoute = createRoute({
  method: "get",
  operationId: "getPlanningGridCell",
  path: "/{workspaceId}/grid/cell",
  tags: TAGS,
  summary: "Get where a grid cell's numbers come from",
  description:
    "Each demand, receipt and planned order of the week. Orders the caller can't open keep their kind and lose their number. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam, query: cellQuery },
  responses: {
    200: jsonResponse("The cell", cellSchema),
    400: invalid,
    403: denied("planning:read"),
    404: notFound("item"),
  },
});

// --- expected demand -----------------------------------------------------

export const forecastRoute = createRoute({
  method: "get",
  operationId: "getDemandForecast",
  path: "/{workspaceId}/forecast",
  tags: TAGS,
  summary: "Get the expected demand grid",
  description:
    "Weekly expected demand per item and site, with what sales orders of each week used up. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam, query: forecastQuery },
  responses: {
    200: jsonResponse("The grid", forecastSchema),
    400: invalid,
    403: denied("planning:read"),
  },
});

export const saveForecastRoute = createRoute({
  method: "put",
  operationId: "saveDemandForecast",
  path: "/{workspaceId}/forecast/{itemId}/{siteId}",
  tags: TAGS,
  summary: "Set expected demand of an item at a site",
  description:
    "Writes the weeks sent; 0 removes a week. Needs planning:update.",
  middleware: workspace(UPDATE),
  request: { params: itemSiteParam, body: json(saveForecastBody) },
  responses: {
    204: { description: "Saved" },
    400: invalid,
    403: denied("planning:update"),
    404: notFound("item or site"),
  },
});

export const clearForecastRoute = createRoute({
  method: "delete",
  operationId: "clearDemandForecast",
  path: "/{workspaceId}/forecast/{itemId}/{siteId}",
  tags: TAGS,
  summary: "Clear expected demand of an item at a site",
  description: "Removes this week and every later one. Needs planning:update.",
  middleware: workspace(UPDATE),
  request: { params: itemSiteParam },
  responses: {
    204: { description: "Cleared" },
    403: denied("planning:update"),
  },
});

export const importForecastRoute = createRoute({
  method: "post",
  operationId: "importDemandForecast",
  path: "/{workspaceId}/forecast/import",
  tags: TAGS,
  summary: "Import expected demand from a CSV file",
  description:
    "Columns item (number), week (a day or 2026-W51), quantity and, optionally, site (code or name). A quantity with a comma and exactly three digits, like 1,000, is refused as quantity_invalid: it could mean a thousand or one. Nothing is saved while any line has a problem. Needs planning:update.",
  middleware: workspace(UPDATE),
  request: { params: workspaceParam, body: json(importForecastBody) },
  responses: {
    200: jsonResponse(
      "What was imported, or the problems",
      forecastImportSchema,
    ),
    400: invalid,
    403: denied("planning:update"),
  },
});

// --- item, sales and shipping helpers ------------------------------------

export const buildRoute = createRoute({
  method: "get",
  operationId: "getItemBuild",
  path: "/{workspaceId}/items/{itemId}/build",
  tags: TAGS,
  summary: "Get what can be built and the build order",
  description:
    "How many can be built from parts in stock now and which part limits it; with a quantity, the sub-assemblies to make in order. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: itemParam, query: buildQuery },
  responses: {
    200: jsonResponse("The build", buildSchema),
    400: invalid,
    403: denied("planning:read"),
    404: notFound("item or site"),
  },
});

export const deliveryRoute = createRoute({
  method: "get",
  operationId: "checkDeliveryDate",
  path: "/{workspaceId}/delivery",
  tags: TAGS,
  summary: "Check when a quantity could be delivered",
  description:
    "Stock and open orders not promised elsewhere first, else the lead time, and for a made item the work centers' free time when Scheduling is on. Nothing is reserved. Needs planning:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam, query: deliveryQuery },
  responses: {
    200: jsonResponse("The check", deliverySchema),
    400: invalid,
    403: denied("planning:read"),
    404: notFound("item"),
    409: errorResponse("No site yet"),
  },
});

export const outboundRoute = createRoute({
  method: "get",
  operationId: "getOutboundSchedule",
  path: "/{workspaceId}/outbound",
  tags: TAGS,
  summary: "Get what has to ship soon",
  description:
    "Open sales order lines promised within the next days, late ones first, with stock and the work order making them. Needs planning:read and sales_order:read.",
  middleware: workspace({ planning: ["read"], sales_order: ["read"] }),
  request: { params: workspaceParam, query: outboundQuery },
  responses: {
    200: jsonResponse("The schedule", outboundSchema),
    400: invalid,
    403: denied("planning:read and sales_order:read"),
  },
});
