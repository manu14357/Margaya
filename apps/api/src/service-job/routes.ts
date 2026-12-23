import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireServiceApp } from "../service/platform";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { taskAccess } from "../work-instruction/access";
import { serviceJobAccess } from "./access";
import {
  boardSchema,
  createdJobSchema,
  deletedVisitSchema,
  estimateDraftSchema,
  floorFindSchema,
  floorPartsSchema,
  jobCostsSchema,
  jobInvoiceSchema,
  jobListSchema,
  jobSchema,
  plannedVisitSchema,
  sentEstimateSchema,
  taskJobSchema,
} from "./response";
import {
  actionBody,
  addPartBody,
  answerEstimateBody,
  boardQuery,
  cancelBody,
  completeBody,
  createJobBody,
  deleteJobQuery,
  estimateBody,
  findQuery,
  invoiceBody,
  jobParam,
  keyBody,
  lineParam,
  listJobsQuery,
  localeQuery,
  partsQuery,
  pdfQuery,
  planVisitBody,
  returnPartBody,
  sendEstimateBody,
  taskParam,
  updateJobBody,
  updatePartBody,
  updateVisitBody,
  visitParam,
  workBody,
  workspaceParam,
} from "./schema";

// The routes of service jobs, mounted under /service. Every one needs the
// Service app on and a permission; a job of a project the caller can't see
// answers 404.

const TAGS = ["Service"];

type Permission = Record<string, string[]>;
const workspace = (permission: Permission) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  requireServiceApp(),
];
const onJob = (permission: Permission) => [
  serviceJobAccess(),
  requireWorkspacePermission(permission),
  requireServiceApp(),
];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const denied = (permission: string) =>
  errorResponse(
    `Missing ${permission}, or the Service app is off in this workspace`,
  );
const gone = errorResponse(
  "Unknown service job, or one in a project you can't see",
);
const invalid = errorResponse("An invalid field");
const notNow = errorResponse(
  "The job's status doesn't allow this now (code STATUS_CONFLICT, with the actions it allows), or something that happened already stands in the way",
);
const refused = errorResponse("A rule blocks the write; nothing was written");
const job200 = jsonResponse("The job", jobSchema);
const pdf200 = {
  description: "The PDF file",
  content: {
    "application/pdf": {
      schema: { type: "string" as const, format: "binary" },
    },
  },
};

// --- reads ---------------------------------------------------------------

export const listRoute = createRoute({
  method: "get",
  operationId: "listServiceJobs",
  path: "/{workspaceId}/jobs",
  tags: TAGS,
  summary: "List service jobs",
  description:
    "Service jobs of the projects you can see, newest first. Filters: text, status (also active and overdue), coverage, estimate, place, customer, unit, project and person. Needs service_job:read.",
  middleware: workspace({ service_job: ["read"] }),
  request: { params: workspaceParam, query: listJobsQuery },
  responses: {
    200: jsonResponse("A page of jobs", jobListSchema),
    400: errorResponse("An invalid filter"),
    403: denied("service_job:read"),
  },
});

export const taskJobRoute = createRoute({
  method: "get",
  operationId: "getTaskServiceJob",
  path: "/{workspaceId}/tasks/{taskId}/job",
  tags: TAGS,
  summary: "Get a task's service job",
  description:
    "The service job whose card the task is, or null. Needs service_job:read.",
  middleware: [
    taskAccess(),
    requireWorkspacePermission({ service_job: ["read"] }),
    requireServiceApp(),
  ],
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The job, or null", taskJobSchema),
    403: denied("service_job:read"),
    404: errorResponse("No such task, or one you can't see"),
  },
});

export const getRoute = createRoute({
  method: "get",
  operationId: "getServiceJob",
  path: "/{workspaceId}/jobs/{jobId}",
  tags: TAGS,
  summary: "Get a service job",
  description:
    "One job with its customer, unit, estimate, parts, time and visits, and the actions you may take now. Prices are null without sales_price:read; costs have a route of their own. Needs service_job:read.",
  middleware: onJob({ service_job: ["read"] }),
  request: { params: jobParam },
  responses: { 200: job200, 403: denied("service_job:read"), 404: gone },
});

export const costsRoute = createRoute({
  method: "get",
  operationId: "getServiceJobCosts",
  path: "/{workspaceId}/jobs/{jobId}/costs",
  tags: TAGS,
  summary: "Get what a service job costs",
  description:
    "Labour, each time entry at the cost rate it had when it was logged, and the parts at what they cost when they were used. Needs service_job:read and cost:read.",
  middleware: onJob({ service_job: ["read"], cost: ["read"] }),
  request: { params: jobParam },
  responses: {
    200: jsonResponse("The costs", jobCostsSchema),
    403: denied("service_job:read or cost:read"),
    404: gone,
  },
});

// --- create, change, delete ----------------------------------------------

export const createJobRoute = createRoute({
  method: "post",
  operationId: "createServiceJob",
  path: "/{workspaceId}/jobs",
  tags: TAGS,
  summary: "Create a service job",
  description:
    "Creates a job for a customer, with the next number and a task in a project, or on an existing task. The coverage is worked out from the unit's warranty when left out. A customer on hold is a warning. Needs service_job:create and task:create in the project (task:update for an existing task).",
  middleware: workspace({ service_job: ["create"] }),
  request: { params: workspaceParam, body: json(createJobBody) },
  responses: {
    200: jsonResponse("The new job", createdJobSchema),
    400: invalid,
    403: denied("service_job:create or the task right in the project"),
    404: errorResponse("Customer, unit, return, project or task not found"),
    409: preflightResponses[409],
    422: refused,
  },
});

export const updateRoute = createRoute({
  method: "patch",
  operationId: "updateServiceJob",
  path: "/{workspaceId}/jobs/{jobId}",
  tags: TAGS,
  summary: "Change a service job",
  description:
    "Changes the job's fields; its title and due date are its task's. Another coverage needs a reason. The terms (coverage, billing, rate and price) are fixed while the customer has the estimate. After the work only the customer message, their reference and the signature name change. Needs service_job:update.",
  middleware: onJob({ service_job: ["update"] }),
  request: { params: jobParam, body: json(updateJobBody) },
  responses: {
    200: job200,
    400: invalid,
    403: denied("service_job:update, or sales_price:read for prices"),
    404: gone,
    409: notNow,
    422: refused,
  },
});

export const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteServiceJob",
  path: "/{workspaceId}/jobs/{jobId}",
  tags: TAGS,
  summary: "Delete a service job",
  description:
    "Deletes a job nothing happened on yet; one with time, parts, visits, a sent estimate or an invoice is cancelled instead. Its task stays, or goes to the trash with task=trash. Needs service_job:delete.",
  middleware: onJob({ service_job: ["delete"] }),
  request: { params: jobParam, query: deleteJobQuery },
  responses: {
    204: { description: "Deleted" },
    403: denied("service_job:delete"),
    404: gone,
    409: notNow,
  },
});

const move = <Action extends "start" | "hold" | "resume" | "reopen">(
  action: Action,
  operationId: string,
  summary: string,
  description: string,
) =>
  createRoute({
    method: "post",
    operationId,
    path: `/{workspaceId}/jobs/{jobId}/${action}` as const,
    tags: TAGS,
    summary,
    description: `${description} Needs service_job:update.`,
    middleware: onJob({ service_job: ["update"] }),
    request: { params: jobParam, body: json(actionBody) },
    responses: {
      200: job200,
      403: denied("service_job:update"),
      404: gone,
      409: notNow,
    },
  });

export const startRoute = move(
  "start",
  "startServiceJob",
  "Start a service job",
  "Moves an open job to in progress, and its task to a started column.",
);
export const holdRoute = move(
  "hold",
  "holdServiceJob",
  "Put a service job on hold",
  "The job waits, for a part or an answer; the reason is for the team.",
);
export const resumeRoute = move(
  "resume",
  "resumeServiceJob",
  "Resume a service job",
  "Takes the job off hold.",
);
export const reopenRoute = move(
  "reopen",
  "reopenServiceJob",
  "Open a finished service job again",
  "Back to in progress. Refused while an invoice bills the job.",
);

export const completeRoute = createRoute({
  method: "post",
  operationId: "completeServiceJob",
  path: "/{workspaceId}/jobs/{jobId}/complete",
  tags: TAGS,
  summary: "Finish a service job",
  description:
    "Needs a resolution. Timers still running and an estimate without an answer are warnings to accept; the timers are stopped. Needs service_job:update.",
  middleware: onJob({ service_job: ["update"] }),
  request: { params: jobParam, body: json(completeBody) },
  responses: {
    200: job200,
    403: denied("service_job:update"),
    404: gone,
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

export const cancelRoute = createRoute({
  method: "post",
  operationId: "cancelServiceJob",
  path: "/{workspaceId}/jobs/{jobId}/cancel",
  tags: TAGS,
  summary: "Cancel a service job",
  description:
    "Refused while parts from stock are on the job. The customer's links stop working; time stays on the task. Needs service_job:update.",
  middleware: onJob({ service_job: ["update"] }),
  request: { params: jobParam, body: json(cancelBody) },
  responses: {
    200: job200,
    403: denied("service_job:update"),
    404: gone,
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

export const workRoute = createRoute({
  method: "put",
  operationId: "writeServiceJobWork",
  path: "/{workspaceId}/jobs/{jobId}/work",
  tags: TAGS,
  summary: "Write down what was found and done",
  description:
    "The technician's findings and resolution, and nothing else. Needs service_job:update.",
  middleware: onJob({ service_job: ["update"] }),
  request: { params: jobParam, body: json(workBody) },
  responses: {
    200: job200,
    400: invalid,
    403: denied("service_job:update"),
    404: gone,
    409: notNow,
  },
});

// --- estimate ------------------------------------------------------------

export const estimateRoute = createRoute({
  method: "put",
  operationId: "saveServiceEstimate",
  path: "/{workspaceId}/jobs/{jobId}/estimate",
  tags: TAGS,
  summary: "Save the estimate of a service job",
  description:
    "Replaces the estimate's lines. A price left out is the customer's price for the item, or the job's hourly rate for labour. Refused while the customer has the estimate. Needs service_job:update and sales_price:read.",
  middleware: onJob({ service_job: ["update"], sales_price: ["read"] }),
  request: { params: jobParam, body: json(estimateBody) },
  responses: {
    200: job200,
    400: invalid,
    403: denied("service_job:update or sales_price:read"),
    404: gone,
    409: notNow,
    422: refused,
  },
});

export const estimatePdfRoute = createRoute({
  method: "get",
  operationId: "getServiceEstimatePdf",
  path: "/{workspaceId}/jobs/{jobId}/estimate/pdf",
  tags: TAGS,
  summary: "Download an estimate as PDF",
  description:
    "What the customer was sent, or the estimate as it stands, marked as a draft. Needs service_job:read and sales_price:read.",
  middleware: onJob({ service_job: ["read"], sales_price: ["read"] }),
  request: { params: jobParam, query: pdfQuery },
  responses: {
    200: pdf200,
    403: denied("service_job:read or sales_price:read"),
    404: gone,
  },
});

export const estimateEmailRoute = createRoute({
  method: "get",
  operationId: "getServiceEstimateEmail",
  path: "/{workspaceId}/jobs/{jobId}/estimate/email",
  tags: TAGS,
  summary: "Get the email an estimate is sent with",
  description:
    "The address, subject and text the send dialog starts with, and whether this server can send email. Needs service_job:bill.",
  middleware: onJob({ service_job: ["bill"] }),
  request: { params: jobParam, query: localeQuery },
  responses: {
    200: jsonResponse("The draft", estimateDraftSchema),
    403: denied("service_job:bill"),
    404: gone,
  },
});

export const sendEstimateRoute = createRoute({
  method: "post",
  operationId: "sendServiceEstimate",
  path: "/{workspaceId}/jobs/{jobId}/estimate/send",
  tags: TAGS,
  summary: "Send an estimate to the customer",
  description:
    "Fixes the estimate, makes the link the customer answers on and, with addresses, emails it with the PDF. Sending again makes a new link and turns the old one off. Needs service_job:bill and sales_price:read.",
  middleware: onJob({ service_job: ["bill"], sales_price: ["read"] }),
  request: { params: jobParam, body: json(sendEstimateBody) },
  responses: {
    200: jsonResponse("The customer's link", sentEstimateSchema),
    400: invalid,
    403: denied("service_job:bill or sales_price:read"),
    404: gone,
    409: preflightResponses[409],
    422: refused,
    429: errorResponse("Too many emails; see Retry-After"),
  },
});

export const answerEstimateRoute = createRoute({
  method: "post",
  operationId: "answerServiceEstimate",
  path: "/{workspaceId}/jobs/{jobId}/estimate/answer",
  tags: TAGS,
  summary: "Write down the customer's answer",
  description:
    "For an answer by phone or mail. An estimate is answered once. Needs service_job:update.",
  middleware: onJob({ service_job: ["update"] }),
  request: { params: jobParam, body: json(answerEstimateBody) },
  responses: {
    200: job200,
    400: invalid,
    403: denied("service_job:update"),
    404: gone,
    409: notNow,
  },
});

export const reviseEstimateRoute = createRoute({
  method: "post",
  operationId: "reviseServiceEstimate",
  path: "/{workspaceId}/jobs/{jobId}/estimate/revise",
  tags: TAGS,
  summary: "Take an estimate back to change it",
  description:
    "Back to a draft; the customer's link stops working and their answer no longer counts. Needs service_job:bill.",
  middleware: onJob({ service_job: ["bill"] }),
  request: { params: jobParam, body: json(keyBody) },
  responses: {
    200: job200,
    403: denied("service_job:bill"),
    404: gone,
    409: notNow,
  },
});

// --- parts, time, invoice ------------------------------------------------

export const addPartRoute = createRoute({
  method: "post",
  operationId: "addServiceJobPart",
  path: "/{workspaceId}/jobs/{jobId}/parts",
  tags: TAGS,
  summary: "Add a part or a charge to a service job",
  description:
    "A stocked part leaves stock at once while Inventory is on. The price is the customer's when left out. Needs service_job:update; naming a price needs sales_price:read.",
  middleware: onJob({ service_job: ["update"] }),
  request: { params: jobParam, body: json(addPartBody) },
  responses: {
    200: job200,
    400: invalid,
    403: denied("service_job:update, or sales_price:read for a price"),
    404: gone,
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

export const updatePartRoute = createRoute({
  method: "patch",
  operationId: "updateServiceJobPart",
  path: "/{workspaceId}/jobs/{jobId}/parts/{lineId}",
  tags: TAGS,
  summary: "Change the words or the price of a used part",
  description: "Needs service_job:update and sales_price:read.",
  middleware: onJob({ service_job: ["update"], sales_price: ["read"] }),
  request: { params: lineParam, body: json(updatePartBody) },
  responses: {
    200: job200,
    400: invalid,
    403: denied("service_job:update or sales_price:read"),
    404: gone,
    409: notNow,
  },
});

export const returnPartRoute = createRoute({
  method: "post",
  operationId: "returnServiceJobPart",
  path: "/{workspaceId}/jobs/{jobId}/parts/{lineId}/return",
  tags: TAGS,
  summary: "Take a part back off a service job",
  description:
    "All of it or some. A part from stock goes back to the bin it came from, unless another is named. Needs service_job:update.",
  middleware: onJob({ service_job: ["update"] }),
  request: { params: lineParam, body: json(returnPartBody) },
  responses: {
    200: job200,
    400: invalid,
    403: denied("service_job:update"),
    404: gone,
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

const timer = <Action extends "start" | "stop">(
  action: Action,
  description: string,
) =>
  createRoute({
    method: "post",
    operationId: `${action}ServiceJobTimer`,
    path: `/{workspaceId}/jobs/{jobId}/timer/${action}` as const,
    tags: TAGS,
    summary: `${action === "start" ? "Start" : "Stop"} your timer on a service job`,
    description: `${description} Needs service_job:update and task:update.`,
    middleware: onJob({ service_job: ["update"], task: ["update"] }),
    request: { params: jobParam },
    responses: {
      200: job200,
      403: denied(
        "service_job:update or task:update, or the project doesn't track time",
      ),
      404: gone,
      409: notNow,
    },
  });
export const startTimerRoute = timer(
  "start",
  "Time goes on the job's task. A waiting job is started, and another timer of yours is stopped.",
);
export const stopTimerRoute = timer("stop", "Stops your own timer only.");

export const invoiceRoute = createRoute({
  method: "post",
  operationId: "invoiceServiceJob",
  path: "/{workspaceId}/jobs/{jobId}/invoice",
  tags: TAGS,
  summary: "Make a draft invoice of a finished service job",
  description:
    "Hours at the job's rate with the parts and charges used, or its one price. A job has one invoice that stands. Needs service_job:bill and sales_price:read.",
  middleware: onJob({ service_job: ["bill"], sales_price: ["read"] }),
  request: { params: jobParam, body: json(invoiceBody) },
  responses: {
    200: jsonResponse("The draft invoice", jobInvoiceSchema),
    400: invalid,
    403: denied("service_job:bill or sales_price:read"),
    404: gone,
    409: notNow,
    422: refused,
  },
});

// --- dispatch ------------------------------------------------------------

export const boardRoute = createRoute({
  method: "get",
  operationId: "getServiceDispatchBoard",
  path: "/{workspaceId}/dispatch",
  tags: TAGS,
  summary: "Get the dispatch board",
  description:
    "The days, the people who can be sent, who goes where, who is away (never why), and the jobs nobody is sent to. A job in a project you can't see only shows as hours. Needs service_job:read.",
  middleware: workspace({ service_job: ["read"] }),
  request: { params: workspaceParam, query: boardQuery },
  responses: {
    200: jsonResponse("The board", boardSchema),
    400: invalid,
    403: denied("service_job:read"),
  },
});

const noVisit = errorResponse(
  "Unknown visit, or one of a job in a project you can't see",
);

export const planVisitRoute = createRoute({
  method: "post",
  operationId: "planServiceVisit",
  path: "/{workspaceId}/dispatch/visits",
  tags: TAGS,
  summary: "Send a person to a job on a day",
  description:
    "A day with too many hours or a person who is away comes back as a warning; the visit is planned anyway. The person is told. Needs service_job:dispatch.",
  middleware: workspace({ service_job: ["dispatch"] }),
  request: { params: workspaceParam, body: json(planVisitBody) },
  responses: {
    200: jsonResponse("The visit", plannedVisitSchema),
    400: invalid,
    403: denied("service_job:dispatch"),
    404: gone,
    409: errorResponse(
      "The job is over, or the person is on it that day already",
    ),
    422: errorResponse("The person can't see the job's project"),
  },
});

export const updateVisitRoute = createRoute({
  method: "patch",
  operationId: "updateServiceVisit",
  path: "/{workspaceId}/dispatch/visits/{visitId}",
  tags: TAGS,
  summary: "Move or change a visit",
  description:
    "Another day, person, length or note. Moved onto a visit of the same job, person and day, the two become one. Needs service_job:dispatch.",
  middleware: workspace({ service_job: ["dispatch"] }),
  request: { params: visitParam, body: json(updateVisitBody) },
  responses: {
    200: jsonResponse("The visit", plannedVisitSchema),
    400: invalid,
    403: denied("service_job:dispatch"),
    404: noVisit,
    409: notNow,
    422: errorResponse("The person can't see the job's project"),
  },
});

export const removeVisitRoute = createRoute({
  method: "delete",
  operationId: "removeServiceVisit",
  path: "/{workspaceId}/dispatch/visits/{visitId}",
  tags: TAGS,
  summary: "Take a visit off the board",
  description: "Needs service_job:dispatch.",
  middleware: workspace({ service_job: ["dispatch"] }),
  request: { params: visitParam },
  responses: {
    200: jsonResponse("Removed", deletedVisitSchema),
    403: denied("service_job:dispatch"),
    404: noVisit,
  },
});

// --- floor ---------------------------------------------------------------

export const findRoute = createRoute({
  method: "get",
  operationId: "findForService",
  path: "/{workspaceId}/floor/find",
  tags: TAGS,
  summary: "Find a job, a unit or a customer by text or scan",
  description:
    "For the technician's page: names and numbers only. A key or device limited to some projects finds jobs only. Needs service_job:read.",
  middleware: workspace({ service_job: ["read"] }),
  request: { params: workspaceParam, query: findQuery },
  responses: {
    200: jsonResponse("What the text names", floorFindSchema),
    400: invalid,
    403: denied("service_job:read"),
  },
});

export const partsRoute = createRoute({
  method: "get",
  operationId: "findServiceParts",
  path: "/{workspaceId}/floor/parts",
  tags: TAGS,
  summary: "Find a part by text or scan",
  description:
    "Items in use, for the technician's page: no stock, price or cost. Needs service_job:update.",
  middleware: workspace({ service_job: ["update"] }),
  request: { params: workspaceParam, query: partsQuery },
  responses: {
    200: jsonResponse("Items", floorPartsSchema),
    400: invalid,
    403: denied("service_job:update"),
  },
});
