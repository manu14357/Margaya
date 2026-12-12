import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { operationAccess, workOrderAccess } from "../work-order/access";
import { requireScheduleApp } from "./platform";
import {
  assignmentSchema,
  capacitySchema,
  operationWhySchema,
  planSchema,
  planStateSchema,
  publishedSchema,
  settingsSchema,
  staffingCopySchema,
  staffingSchema,
  whatIfSchema,
} from "./response";
import {
  acknowledgedBody,
  assignmentParam,
  capacityQuery,
  copyStaffingBody,
  createAssignmentBody,
  operationParam,
  orderParam,
  planQuery,
  publishBody,
  staffingQuery,
  updateAssignmentBody,
  updateOperationBody,
  updateOrderBody,
  updateSettingsBody,
  workspaceParam,
} from "./schema";

// The schedule, mounted under /scheduling. It suggests: no route here
// changes an order's dates, and only "publish" touches the floor's queue.

const TAGS = ["Scheduling"];

type Permission = Record<string, string[]>;
const READ: Permission = { schedule: ["read"], work_order: ["read"] };
const WRITE: Permission = { schedule: ["update"], work_order: ["read"] };

const workspace = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireScheduleApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Scheduling app is off in this workspace`,
  );
const invalid = errorResponse("An invalid field");
const operationGone = errorResponse(
  "Unknown operation, or one of an order in a project you can't see",
);
const orderGone = errorResponse(
  "Unknown work order, or one in a project you can't see",
);
const onOperation = (permission: Permission) => [
  operationAccess(),
  requireWorkspacePermission(permission),
  requireScheduleApp(),
];
const onOrder = (permission: Permission) => [
  workOrderAccess(),
  requireWorkspacePermission(permission),
  requireScheduleApp(),
];

// --- settings ------------------------------------------------------------

export const settingsRoute = createRoute({
  method: "get",
  operationId: "getScheduleSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Get the scheduling settings",
  description:
    "What the plan has to respect. The working hours are under calendars. Needs schedule:read.",
  middleware: workspace({ schedule: ["read"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    403: denied("schedule:read"),
  },
});

export const updateSettingsRoute = createRoute({
  method: "patch",
  operationId: "updateScheduleSettings",
  path: "/{workspaceId}/settings",
  tags: TAGS,
  summary: "Change the scheduling settings",
  description:
    "Only the fields sent change, and a new plan is made. Needs workspace:manage_settings.",
  middleware: workspace({ workspace: ["manage_settings"] }),
  request: { params: workspaceParam, body: json(updateSettingsBody) },
  responses: {
    200: jsonResponse("The settings", settingsSchema),
    400: invalid,
    403: denied("workspace:manage_settings"),
  },
});

// --- the plan ------------------------------------------------------------

export const planRoute = createRoute({
  method: "get",
  operationId: "getSchedulePlan",
  path: "/{workspaceId}/plan",
  tags: TAGS,
  summary: "Get the plan for a stretch of time",
  description:
    "Work centers with their open hours and maintenance, every open order, and the operations in this time, as the last plan has them. Work in projects you can't see shows as busy time only. Needs schedule:read and work_order:read.",
  middleware: workspace(READ),
  request: { params: workspaceParam, query: planQuery },
  responses: {
    200: jsonResponse("The plan", planSchema),
    400: errorResponse("An invalid or too long stretch of time"),
    403: denied("schedule:read"),
    404: errorResponse("Unknown site"),
  },
});

export const planStateRoute = createRoute({
  method: "get",
  operationId: "getSchedulePlanState",
  path: "/{workspaceId}/plan/state",
  tags: TAGS,
  summary: "Get how fresh the plan is",
  description:
    "When it was made, whether a new one is on its way and how many orders changed since. Needs schedule:read.",
  middleware: workspace({ schedule: ["read"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The state of the plan", planStateSchema),
    403: denied("schedule:read"),
  },
});

export const runPlanRoute = createRoute({
  method: "post",
  operationId: "runSchedulePlan",
  path: "/{workspaceId}/plan/run",
  tags: TAGS,
  summary: "Plan again now",
  description:
    "Makes a new plan of every site and answers when it is done. Nothing on the orders changes. Needs schedule:update.",
  middleware: workspace({ schedule: ["update"] }),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The state of the plan", planStateSchema),
    403: denied("schedule:update"),
    409: errorResponse("Other plans are still being made; try again"),
  },
});

export const publishRoute = createRoute({
  method: "post",
  operationId: "publishSchedulePlan",
  path: "/{workspaceId}/plan/publish",
  tags: TAGS,
  summary: "Give the floor the plan's order of work",
  description:
    "Writes the plan's sequence into the queues of the work centers, over the places people gave. Orders' dates stay as they are. Needs schedule:update and work_order:update.",
  middleware: workspace({ schedule: ["update"], work_order: ["update"] }),
  request: { params: workspaceParam, body: json(publishBody) },
  responses: {
    200: jsonResponse("What changed", publishedSchema),
    400: invalid,
    403: denied("schedule:update and work_order:update"),
    409: errorResponse("There is no plan yet"),
  },
});

export const operationWhyRoute = createRoute({
  method: "get",
  operationId: "getScheduledOperation",
  path: "/{workspaceId}/plan/operations/{operationId}",
  tags: TAGS,
  summary: "Get why an operation is planned when it is",
  description:
    "Its work and hours, what it waits for, who may do it and what material is missing. Needs schedule:read and work_order:read.",
  middleware: onOperation(READ),
  request: { params: operationParam },
  responses: {
    200: jsonResponse("The operation", operationWhySchema),
    403: denied("schedule:read"),
    404: operationGone,
  },
});

export const updateOperationRoute = createRoute({
  method: "patch",
  operationId: "updateScheduledOperation",
  path: "/{workspaceId}/plan/operations/{operationId}",
  tags: TAGS,
  summary: "Pin an operation's start or its need-by time",
  description:
    "A pinned start is kept for it, and others are planned around it. A need-by time is a target: operations before it are worked back from it. Null lets the plan decide again. Asks for a new plan. Needs schedule:update.",
  middleware: onOperation(WRITE),
  request: { params: operationParam, body: json(updateOperationBody) },
  responses: {
    200: jsonResponse("The operation", operationWhySchema),
    400: invalid,
    403: denied("schedule:update"),
    404: operationGone,
    409: errorResponse("The operation or its order is finished"),
  },
});

export const updateOrderRoute = createRoute({
  method: "patch",
  operationId: "updateScheduledOrder",
  path: "/{workspaceId}/plan/orders/{orderId}",
  tags: TAGS,
  summary: "Say how much an order's due date matters",
  description: "Asks for a new plan. Needs schedule:update.",
  middleware: onOrder(WRITE),
  request: { params: orderParam, body: json(updateOrderBody) },
  responses: {
    200: jsonResponse("The state of the plan", planStateSchema),
    400: invalid,
    403: denied("schedule:update"),
    404: orderGone,
    409: errorResponse("The order is finished"),
  },
});

export const whatIfRoute = createRoute({
  method: "post",
  operationId: "askScheduleWhatIf",
  path: "/{workspaceId}/plan/orders/{orderId}/what-if",
  tags: TAGS,
  summary: "Ask for the best that can be done for one order",
  description:
    "Plans once more with this order first, also when it is still a draft, and says what would finish later because of it. Saves nothing. Needs schedule:update.",
  middleware: onOrder(WRITE),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The answer", whatIfSchema),
    403: denied("schedule:update"),
    404: orderGone,
    409: errorResponse("The order is finished"),
  },
});

// --- capacity and people -------------------------------------------------

export const capacityRoute = createRoute({
  method: "get",
  operationId: "getScheduleCapacity",
  path: "/{workspaceId}/capacity",
  tags: TAGS,
  summary: "Get open and booked hours per work center and week",
  description:
    "Open hours are the plan's own, maintenance taken out; booked hours count every order, also those you can't see. Weeks start on Monday. Needs schedule:read.",
  middleware: workspace({ schedule: ["read"] }),
  request: { params: workspaceParam, query: capacityQuery },
  responses: {
    200: jsonResponse("The hours", capacitySchema),
    400: errorResponse("An invalid filter"),
    403: denied("schedule:read"),
    404: errorResponse("Unknown site"),
  },
});

export const staffingRoute = createRoute({
  method: "get",
  operationId: "getStaffingBoard",
  path: "/{workspaceId}/staffing",
  tags: TAGS,
  summary: "Get who works where",
  description:
    "Work centers, people with their shift and days away (never why), and who is put where on each day. Needs schedule:read.",
  middleware: workspace({ schedule: ["read"] }),
  request: { params: workspaceParam, query: staffingQuery },
  responses: {
    200: jsonResponse("The board", staffingSchema),
    400: errorResponse("An invalid or too long stretch of days"),
    403: denied("schedule:read"),
    404: errorResponse("Unknown site"),
  },
});

const STAFFING_CHECKS =
  "Being away, a missing skill, another shift, too many hours and a holiday answer 409 as warnings; send their codes in acknowledgedWarnings to go ahead.";

const staffingRefused = {
  400: invalid,
  403: denied("schedule:update"),
  409: {
    ...preflightResponses[409],
    description: `${preflightResponses[409].description}. Plain text when the person is already there on that day.`,
  },
};

export const createAssignmentRoute = createRoute({
  method: "post",
  operationId: "createStaffingAssignment",
  path: "/{workspaceId}/staffing",
  tags: TAGS,
  summary: "Put somebody on a work center for a day",
  description: `${STAFFING_CHECKS} Needs schedule:update.`,
  middleware: workspace({ schedule: ["update"] }),
  request: {
    params: workspaceParam,
    body: json(createAssignmentBody.extend(acknowledgedBody)),
  },
  responses: {
    201: jsonResponse("The assignment", assignmentSchema),
    ...staffingRefused,
  },
});

export const copyStaffingRoute = createRoute({
  method: "post",
  operationId: "copyStaffing",
  path: "/{workspaceId}/staffing/copy",
  tags: TAGS,
  summary: "Copy who works where to other days",
  description:
    "Copies 1 to 7 days, one by one, to the days from `to` on. What is there stays; people who are away and holidays are left out. Needs schedule:update.",
  middleware: workspace({ schedule: ["update"] }),
  request: { params: workspaceParam, body: json(copyStaffingBody) },
  responses: {
    200: jsonResponse("How many were copied", staffingCopySchema),
    400: invalid,
    403: denied("schedule:update"),
  },
});

export const updateAssignmentRoute = createRoute({
  method: "patch",
  operationId: "updateStaffingAssignment",
  path: "/{workspaceId}/staffing/{assignmentId}",
  tags: TAGS,
  summary: "Move or change an assignment",
  description: `${STAFFING_CHECKS} Needs schedule:update.`,
  middleware: workspace({ schedule: ["update"] }),
  request: {
    params: assignmentParam,
    body: json(updateAssignmentBody.extend(acknowledgedBody)),
  },
  responses: {
    200: jsonResponse("The assignment", assignmentSchema),
    404: errorResponse("Unknown assignment"),
    ...staffingRefused,
  },
});

export const deleteAssignmentRoute = createRoute({
  method: "delete",
  operationId: "deleteStaffingAssignment",
  path: "/{workspaceId}/staffing/{assignmentId}",
  tags: TAGS,
  summary: "Take somebody off a work center",
  description: "Needs schedule:update.",
  middleware: workspace({ schedule: ["update"] }),
  request: { params: assignmentParam },
  responses: {
    204: { description: "Removed" },
    403: denied("schedule:update"),
    404: errorResponse("Unknown assignment"),
  },
});
