import { idempotent } from "../idempotency/middleware";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireProductionApp } from "../production/platform";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { operationAccess, workOrderAccess } from "../work-order/access";
import {
  earlierWorkSchema,
  explainedSchema,
  finishedSchema,
  floorOperationSchema,
  floorScanSchema,
  floorWorkCenterListSchema,
  machineDownSchema,
  mineSchema,
  operationModelsSchema,
  operationStateSchema,
  pausedSchema,
  queueSchema,
  reportedSchema,
  reversedSchema,
  shiftEndedSchema,
  startedSchema,
  stepAnsweredSchema,
  stopListSchema,
  travelerSchema,
} from "./response";
import {
  dispatchBody,
  earlierWorkBody,
  endShiftBody,
  finishBody,
  lotParam,
  machineDownBody,
  operationParam,
  orderParam,
  pauseBody,
  queueQuery,
  reopenBody,
  reportBody,
  reportParam,
  reverseBody,
  scanQuery,
  startBody,
  stepAnswerBody,
  stepParam,
  stopReasonBody,
  workCenterParam,
  workspaceParam,
} from "./schema";

// The floor: queues, one operation, a unit, and what people do there. Every
// write honours an Idempotency-Key, so a device that lost its connection can
// send it again.

const TAGS = ["Production"];
const NOT_FOUND = "Unknown operation, or one in a project you can't see";
const IDEMPOTENT =
  "Send an Idempotency-Key header to make a repeat safe. Needs work_order:report.";

const reads = [
  workspaceAccess.fromParam(),
  requireWorkspacePermission({ work_order: ["read"] }),
  requireProductionApp(),
];
const at = (permission: "read" | "report" | "update" | "supervise") => [
  operationAccess(),
  requireWorkspacePermission({ work_order: [permission] }),
  requireProductionApp(),
];
const writes = (permission: "report" | "update" | "supervise" = "report") => [
  ...at(permission),
  idempotent(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Production app is off in this workspace`,
  );
const refused = {
  400: errorResponse("An invalid field"),
  403: denied("work_order:report"),
  404: errorResponse(NOT_FOUND),
  ...preflightResponses,
};

export const queueRoute = createRoute({
  method: "get",
  operationId: "getFloorQueue",
  path: "/{workspaceId}/floor/queue",
  tags: TAGS,
  summary: "Get the floor queue",
  description:
    "Open operations of released orders, in the order each work center takes them: the places people set first, then priority and due date. At most 500 cards; total counts all of them. Needs work_order:read.",
  middleware: reads,
  request: { params: workspaceParam, query: queueQuery },
  responses: {
    200: jsonResponse("The queue", queueSchema),
    403: denied("work_order:read"),
  },
});

export const mineRoute = createRoute({
  method: "get",
  operationId: "getMyFloorWork",
  path: "/{workspaceId}/floor/mine",
  tags: TAGS,
  summary: "Get my work on the floor",
  description:
    "Where the caller's timers run, what is assigned to them and where they worked last. Needs work_order:read.",
  middleware: reads,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The caller's work", mineSchema),
    403: denied("work_order:read"),
  },
});

export const workCentersRoute = createRoute({
  method: "get",
  operationId: "listFloorWorkCenters",
  path: "/{workspaceId}/floor/work-centers",
  tags: TAGS,
  summary: "List the floor's work centers",
  description:
    "The active work centers, whether they are down, and how much waits at each. Needs work_order:read.",
  middleware: reads,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The work centers", floorWorkCenterListSchema),
    403: denied("work_order:read"),
  },
});

export const scanRoute = createRoute({
  method: "get",
  operationId: "scanOnFloor",
  path: "/{workspaceId}/floor/scan",
  tags: TAGS,
  summary: "Look a floor label up",
  description:
    "What a scanned label opens: a unit, an operation, or a work order's open operations. It changes nothing. Needs work_order:read.",
  middleware: reads,
  request: { params: workspaceParam, query: scanQuery },
  responses: {
    200: jsonResponse("What the code names", floorScanSchema),
    403: denied("work_order:read"),
  },
});

export const unitRoute = createRoute({
  method: "get",
  operationId: "getUnitTraveler",
  path: "/{workspaceId}/floor/units/{lotId}",
  tags: TAGS,
  summary: "Get a unit's traveler",
  description:
    "Where a serial unit or batch of a work order has been, what was reported about it and where it goes next. Needs work_order:read.",
  middleware: reads,
  request: { params: lotParam },
  responses: {
    200: jsonResponse("The traveler", travelerSchema),
    403: denied("work_order:read"),
    404: errorResponse(
      "No work order makes this lot, or it is in a project you can't see",
    ),
  },
});

export const operationRoute = createRoute({
  method: "get",
  operationId: "getFloorOperation",
  path: "/{workspaceId}/floor/operations/{operationId}",
  tags: TAGS,
  summary: "Get an operation for the floor",
  description:
    "Everything the operation screen shows: steps with their newest answers, units, reports, timers, and what keeps it from starting or finishing. Needs work_order:read.",
  middleware: at("read"),
  request: { params: operationParam },
  responses: {
    200: jsonResponse("The operation", floorOperationSchema),
    403: denied("work_order:read"),
    404: errorResponse(NOT_FOUND),
  },
});

export const modelsRoute = createRoute({
  method: "get",
  operationId: "listOperationModels",
  path: "/{workspaceId}/floor/operations/{operationId}/models",
  tags: TAGS,
  summary: "List the 3D models of what an operation makes",
  description:
    "The model files of the order's item, the ones the caller's role may open. A shared device opens these, and no other file of the item, while an order on the floor makes it. Needs work_order:read.",
  middleware: at("read"),
  request: { params: operationParam },
  responses: {
    200: jsonResponse("The models", operationModelsSchema),
    403: denied("work_order:read"),
    404: errorResponse(NOT_FOUND),
  },
});

export const startRoute = createRoute({
  method: "post",
  operationId: "startOperation",
  path: "/{workspaceId}/floor/operations/{operationId}/start",
  tags: TAGS,
  summary: "Start a timer at an operation",
  description: `Starts setup or labour time for the caller, or machine time for the work center. Stops the caller's other timer, and starts the order when it is the first work on it. Pressing it twice starts one timer. ${IDEMPOTENT}`,
  middleware: writes(),
  request: { params: operationParam, body: json(startBody) },
  responses: { 200: jsonResponse("The timer", startedSchema), ...refused },
});

export const pauseRoute = createRoute({
  method: "post",
  operationId: "pauseOperation",
  path: "/{workspaceId}/floor/operations/{operationId}/pause",
  tags: TAGS,
  summary: "Stop a timer at an operation",
  description: `Stops the caller's timer there, or the machine's. Never refused: without a running timer nothing happens. When nothing runs there any more, that is a stop, and its reason can be given next. ${IDEMPOTENT}`,
  middleware: writes(),
  request: { params: operationParam, body: json(pauseBody) },
  responses: {
    200: jsonResponse("The operation's status and its stop", pausedSchema),
    403: refused[403],
    404: refused[404],
  },
});

export const stopReasonRoute = createRoute({
  method: "post",
  operationId: "explainOperationStop",
  path: "/{workspaceId}/floor/operations/{operationId}/stop-reason",
  tags: TAGS,
  summary: "Say why work stopped",
  description: `A reason from the workspace's list, a note, or both. Sending it again replaces what was said. Anyone explains their own stop; someone else's also needs work_order:update. Nothing happens when nothing was stopped. ${IDEMPOTENT}`,
  middleware: writes(),
  request: { params: operationParam, body: json(stopReasonBody) },
  responses: {
    200: jsonResponse("The stop it is about", explainedSchema),
    400: refused[400],
    403: refused[403],
    404: refused[404],
  },
});

export const orderStopsRoute = createRoute({
  method: "get",
  operationId: "listWorkOrderStops",
  path: "/{workspaceId}/floor/orders/{orderId}/stops",
  tags: TAGS,
  summary: "List a work order's stops",
  description:
    "When work at its operations stood still, for how long and why, the newest 200 first. Needs work_order:read.",
  middleware: [
    workOrderAccess(),
    requireWorkspacePermission({ work_order: ["read"] }),
    requireProductionApp(),
  ],
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The stops", stopListSchema),
    403: denied("work_order:read"),
    404: errorResponse("Unknown order, or one in a project you can't see"),
  },
});

export const reportRoute = createRoute({
  method: "post",
  operationId: "reportOperationQuantity",
  path: "/{workspaceId}/floor/operations/{operationId}/reports",
  tags: TAGS,
  summary: "Report pieces at an operation",
  description: `Good, scrapped or reworked pieces. What two people report at the same time adds up. Scrap needs a reason or a note. ${IDEMPOTENT}`,
  middleware: writes(),
  request: { params: operationParam, body: json(reportBody) },
  responses: { 200: jsonResponse("The counters", reportedSchema), ...refused },
});

export const earlierWorkRoute = createRoute({
  method: "post",
  operationId: "enterEarlierWork",
  path: "/{workspaceId}/operations/{operationId}/earlier-work",
  tags: TAGS,
  summary: "Enter earlier work",
  description:
    "Work of the past 92 days that nobody recorded: a finished time entry for the person or the machine, and the pieces made in it, dated when it ended. Reporting rules apply as on the floor: the quantity, what comes before, reasons, units, skills. Material that is issued by itself and finished goods are posted on the day of the work. Starts and stops no timer. Refused for time that overlaps other time of the same person or machine, for a day that is locked in Costing and for a week that was handed in or approved. The person is notified. Correct it like other work: take the reports back, and change or delete the time entry. Send an Idempotency-Key header to make a repeat safe. Needs work_order:supervise.",
  middleware: writes("supervise"),
  request: { params: operationParam, body: json(earlierWorkBody) },
  responses: {
    200: jsonResponse("What was recorded", earlierWorkSchema),
    ...refused,
    403: denied("work_order:supervise"),
  },
});

export const reverseRoute = createRoute({
  method: "post",
  operationId: "reverseOperationQuantity",
  path: "/{workspaceId}/floor/operations/{operationId}/reports/{quantityId}/reverse",
  tags: TAGS,
  summary: "Take a report back",
  description: `Adds the opposite of a report; the report stays in the history. Anyone takes back their own; someone else's also needs work_order:update. ${IDEMPOTENT}`,
  middleware: writes(),
  request: { params: reportParam, body: json(reverseBody) },
  responses: {
    200: jsonResponse("The correction", reversedSchema),
    ...refused,
  },
});

export const finishRoute = createRoute({
  method: "post",
  operationId: "finishOperation",
  path: "/{workspaceId}/floor/operations/{operationId}/finish",
  tags: TAGS,
  summary: "Finish an operation",
  description: `Checks the pieces, the required steps, the inspection and the instruction, stops the timers there and frees the next operations. After the last one the order is completed and what was made is received. ${IDEMPOTENT}`,
  middleware: writes(),
  request: { params: operationParam, body: json(finishBody) },
  responses: {
    200: jsonResponse("What comes next", finishedSchema),
    ...refused,
  },
});

export const reopenRoute = createRoute({
  method: "post",
  operationId: "reopenOperation",
  path: "/{workspaceId}/floor/operations/{operationId}/reopen",
  tags: TAGS,
  summary: "Open a finished operation again",
  description:
    "To add to it or correct it, while the order is not completed. Send an Idempotency-Key header to make a repeat safe. Needs work_order:update.",
  middleware: writes("update"),
  request: { params: operationParam, body: json(reopenBody) },
  responses: {
    200: jsonResponse("The operation's status", operationStateSchema),
    ...refused,
    403: denied("work_order:update"),
  },
});

export const stepRoute = createRoute({
  method: "post",
  operationId: "answerOperationStep",
  path: "/{workspaceId}/floor/operations/{operationId}/steps/{stepId}/answers",
  tags: TAGS,
  summary: "Answer a step of an operation",
  description: `The newest answer counts; earlier ones stay in the history. For a photo, add the file to the operation's files first (record type work_order_operation). ${IDEMPOTENT}`,
  middleware: writes(),
  request: { params: stepParam, body: json(stepAnswerBody) },
  responses: {
    200: jsonResponse("The answer", stepAnsweredSchema),
    ...refused,
  },
});

export const endShiftRoute = createRoute({
  method: "post",
  operationId: "endShift",
  path: "/{workspaceId}/floor/end-shift",
  tags: TAGS,
  summary: "End my shift",
  description: `Stops every production timer of the caller. Finishes nothing. ${IDEMPOTENT}`,
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_order: ["report"] }),
    requireProductionApp(),
    idempotent(),
  ],
  request: { params: workspaceParam, body: json(endShiftBody) },
  responses: {
    200: jsonResponse("How many timers stopped", shiftEndedSchema),
    400: refused[400],
    403: refused[403],
  },
});

export const machineDownRoute = createRoute({
  method: "post",
  operationId: "markMachineDown",
  path: "/{workspaceId}/floor/work-centers/{workCenterId}/down",
  tags: TAGS,
  summary: "Mark a machine down",
  description: `Raises a "down" maintenance order for the work center in the project the Maintenance settings name for floor requests: the floor refuses new work there and the plan leaves it out until that order is completed or cancelled. Down already: nothing new. Needs the Maintenance app. ${IDEMPOTENT}`,
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ work_order: ["report"] }),
    requireProductionApp(),
    idempotent(),
  ],
  request: { params: workCenterParam, body: json(machineDownBody) },
  responses: {
    200: jsonResponse("It is down", machineDownSchema),
    400: refused[400],
    403: refused[403],
    404: errorResponse("Unknown work center"),
    409: errorResponse(
      "The Maintenance app is off, or no project is set for floor requests",
    ),
  },
});

export const dispatchRoute = createRoute({
  method: "patch",
  operationId: "dispatchOperation",
  path: "/{workspaceId}/floor/operations/{operationId}/dispatch",
  tags: TAGS,
  summary: "Plan an operation",
  description:
    "Moves it to another work center, gives it to a person (who is notified) or sets its place in the queue. Refused while a timer runs there, for a work center that doesn't run its process, and once it is finished. Needs work_order:update.",
  middleware: writes("update"),
  request: { params: operationParam, body: json(dispatchBody) },
  responses: {
    200: jsonResponse("The operation's status", operationStateSchema),
    ...refused,
    403: denied("work_order:update"),
  },
});
