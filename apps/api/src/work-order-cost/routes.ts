import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireProductionApp } from "../production/platform";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { workOrderAccess } from "../work-order/access";
import {
  costRefSchema,
  dashboardSchema,
  inProgressSchema,
  orderCostSchema,
  recordListSchema,
  recordRefSchema,
  recordVersionSchema,
} from "./response";
import {
  addCostBody,
  costParam,
  dashboardQuery,
  inProgressQuery,
  orderParam,
  recordPdfQuery,
  saveRecordBody,
  versionParam,
  workspaceParam,
} from "./schema";

// Costs, production records and the dashboard of work orders, mounted under
// /production. Every route that answers with an amount needs cost:read; the
// records have no costs in them.

const TAGS = ["Production"];

type Permission = Record<string, string[]>;
const orderAccess = (permission: Permission) => [
  workOrderAccess(),
  requireWorkspacePermission(permission),
  requireProductionApp(),
];
const workspaceRead = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireProductionApp(),
];
const READ_COST = { work_order: ["read"], cost: ["read"] };
const CHANGE_COST = { work_order: ["update"], cost: ["read"] };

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
const invalid = errorResponse("An invalid field");

export const costRoute = createRoute({
  method: "get",
  operationId: "getWorkOrderCost",
  path: "/{workspaceId}/orders/{orderId}/cost",
  tags: TAGS,
  summary: "Get an order's costs",
  description:
    "What the order cost so far against its estimate, per operation and material, and what is still in it. Hours are priced at the work center's rates; a project's own cost prices the same hours at each person's rate, so never add the two. Needs work_order:read and cost:read.",
  middleware: orderAccess(READ_COST),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The costs", orderCostSchema),
    403: denied("work_order:read or cost:read"),
    404: gone,
  },
});

export const addCostRoute = createRoute({
  method: "post",
  operationId: "addWorkOrderCost",
  path: "/{workspaceId}/orders/{orderId}/cost/entries",
  tags: TAGS,
  summary: "Add a cost to an order by hand",
  description:
    "For what the order can't know of, such as a subcontractor. Refused on a closed or cancelled order, and before the costing lock date. Needs work_order:update and cost:read.",
  middleware: orderAccess(CHANGE_COST),
  request: { params: orderParam, body: json(addCostBody) },
  responses: {
    201: jsonResponse("The cost", costRefSchema),
    400: invalid,
    403: denied("work_order:update or cost:read"),
    404: gone,
    409: errorResponse("The order's costs are settled, or the date is locked"),
  },
});

export const removeCostRoute = createRoute({
  method: "delete",
  operationId: "removeWorkOrderCost",
  path: "/{workspaceId}/orders/{orderId}/cost/entries/{costId}",
  tags: TAGS,
  summary: "Take back a cost added by hand",
  description:
    "Writes the opposite amount; nothing is deleted. Needs work_order:update and cost:read.",
  middleware: orderAccess(CHANGE_COST),
  request: { params: costParam },
  responses: {
    204: { description: "Taken back" },
    403: denied("work_order:update or cost:read"),
    404: errorResponse("Unknown work order or cost"),
    409: errorResponse("The order's costs are settled, or the date is locked"),
  },
});

export const priceRoute = createRoute({
  method: "post",
  operationId: "priceWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/cost/price",
  tags: TAGS,
  summary: "Price what has no cost yet",
  description:
    "Prices time and material that had no rate or cost when they were booked. What has a cost already is left alone. Needs work_order:update and cost:read.",
  middleware: orderAccess(CHANGE_COST),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The costs", orderCostSchema),
    403: denied("work_order:update or cost:read"),
    404: gone,
  },
});

export const recordsRoute = createRoute({
  method: "get",
  operationId: "listProductionRecords",
  path: "/{workspaceId}/orders/{orderId}/records",
  tags: TAGS,
  summary: "Get an order's production record",
  description:
    "The facts as they are now, the saved versions, and what changed since the newest one. No costs. Needs work_order:read.",
  middleware: orderAccess({ work_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The record", recordListSchema),
    403: denied("work_order:read"),
    404: gone,
  },
});

export const saveRecordRoute = createRoute({
  method: "post",
  operationId: "saveProductionRecord",
  path: "/{workspaceId}/orders/{orderId}/records",
  tags: TAGS,
  summary: "Save a version of the production record",
  description:
    "Freezes the facts as the next version; the version before it is replaced. The order must be completed, and something must have changed. Correcting a confirmed version needs a reason. Needs work_order:complete.",
  middleware: orderAccess({ work_order: ["complete"] }),
  request: { params: orderParam, body: json(saveRecordBody) },
  responses: {
    201: jsonResponse("The new version", recordRefSchema),
    400: invalid,
    403: denied("work_order:complete"),
    404: gone,
    409: errorResponse("The order isn't completed, or nothing changed"),
  },
});

const versionGone = errorResponse("Unknown work order or version");

export const recordRoute = createRoute({
  method: "get",
  operationId: "getProductionRecord",
  path: "/{workspaceId}/orders/{orderId}/records/{version}",
  tags: TAGS,
  summary: "Get a version of the production record",
  description:
    "The frozen facts and what differs from the version before. Needs work_order:read.",
  middleware: orderAccess({ work_order: ["read"] }),
  request: { params: versionParam },
  responses: {
    200: jsonResponse("The version", recordVersionSchema),
    400: invalid,
    403: denied("work_order:read"),
    404: versionGone,
  },
});

const unsignable = errorResponse(
  "Not the newest version, already signed, or the order changed since",
);

export const reviewRoute = createRoute({
  method: "post",
  operationId: "reviewProductionRecord",
  path: "/{workspaceId}/orders/{orderId}/records/{version}/review",
  tags: TAGS,
  summary: "Mark the production record as reviewed",
  description:
    "Optional first check, by name. Only the newest draft, and only while the order still says the same. Needs work_order:complete.",
  middleware: orderAccess({ work_order: ["complete"] }),
  request: { params: versionParam },
  responses: {
    204: { description: "Reviewed" },
    400: invalid,
    403: denied("work_order:complete"),
    404: versionGone,
    409: unsignable,
  },
});

export const confirmRoute = createRoute({
  method: "post",
  operationId: "confirmProductionRecord",
  path: "/{workspaceId}/orders/{orderId}/records/{version}/confirm",
  tags: TAGS,
  summary: "Confirm the production record",
  description:
    "The final check, by name. Only the newest version, and only while the order still says the same. Needs work_order:close.",
  middleware: orderAccess({ work_order: ["close"] }),
  request: { params: versionParam },
  responses: {
    204: { description: "Confirmed" },
    400: invalid,
    403: denied("work_order:close"),
    404: versionGone,
    409: unsignable,
  },
});

export const recordPdfRoute = createRoute({
  method: "get",
  operationId: "getProductionRecordPdf",
  path: "/{workspaceId}/orders/{orderId}/records/{version}/pdf",
  tags: TAGS,
  summary: "Download a production record as PDF",
  description: "The saved version, without costs. Needs work_order:read.",
  middleware: orderAccess({ work_order: ["read"] }),
  request: { params: versionParam, query: recordPdfQuery },
  responses: {
    200: {
      description: "The PDF file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    400: invalid,
    403: denied("work_order:read"),
    404: versionGone,
  },
});

export const dashboardRoute = createRoute({
  method: "get",
  operationId: "getProductionDashboard",
  path: "/{workspaceId}/dashboard",
  tags: TAGS,
  summary: "Get the production dashboard",
  description:
    "Open, late and finished orders, output and scrap by reason per unit, and hours by work center. Costs are null without cost:read. Orders of projects you can't see are left out. Needs work_order:read.",
  middleware: workspaceRead({ work_order: ["read"] }),
  request: { params: workspaceParam, query: dashboardQuery },
  responses: {
    200: jsonResponse("The dashboard", dashboardSchema),
    400: invalid,
    403: denied("work_order:read"),
  },
});

export const inProgressRoute = createRoute({
  method: "get",
  operationId: "listWorkInProgress",
  path: "/{workspaceId}/dashboard/work-in-progress",
  tags: TAGS,
  summary: "List work in progress",
  description:
    "Orders that are not closed and still hold cost, the most expensive first. Needs work_order:read and cost:read.",
  middleware: workspaceRead(READ_COST),
  request: { params: workspaceParam, query: inProgressQuery },
  responses: {
    200: jsonResponse("The orders", inProgressSchema),
    400: invalid,
    403: denied("work_order:read or cost:read"),
  },
});

export const inProgressExportRoute = createRoute({
  method: "get",
  operationId: "exportWorkInProgress",
  path: "/{workspaceId}/dashboard/work-in-progress/export",
  tags: TAGS,
  summary: "Export work in progress as CSV",
  description:
    "The whole list as CSV, at most 5,000 rows (X-Margaya-Truncated says when it was cut). Needs work_order:read and cost:read.",
  middleware: workspaceRead(READ_COST),
  request: { params: workspaceParam },
  responses: {
    200: {
      description: "The CSV file",
      content: { "text/csv": { schema: { type: "string" as const } } },
    },
    403: denied("work_order:read or cost:read"),
  },
});
