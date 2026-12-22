import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { requireProductionApp } from "../production/platform";
import { recordFileSchema } from "../record-file/response";
import { preflightResponses } from "../utils/posting";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { operationAccess } from "../work-order/access";
import { runAccess, taskAccess } from "./access";
import {
  comparisonSchema,
  deletedSchema,
  instructionListSchema,
  instructionSchema,
  instructionUseSchema,
  runListSchema,
  runSchema,
  targetStateSchema,
  versionSchema,
} from "./response";
import {
  answerStepBody,
  compareQuery,
  createInstructionBody,
  createStepBody,
  createVersionBody,
  duplicateInstructionBody,
  finishRunBody,
  instructionParam,
  itemModelBody,
  linkTaskBody,
  listInstructionsQuery,
  listRunsQuery,
  operationParam,
  orderStepsBody,
  publishVersionBody,
  runParam,
  runStepParam,
  startOperationRunBody,
  stepParam,
  taskParam,
  updateInstructionBody,
  updateStepBody,
  versionParam,
  workspaceParam,
} from "./schema";

// What the work-instruction routes take, answer and need; index.ts handles
// them. Every route needs the Production app on.

const TAGS = ["Work instructions"];
const APP_OFF = "the Production app is off in this workspace";
const app = requireProductionApp();

const needs = (permission: Record<string, string[]>) => [
  workspaceAccess.fromParam(),
  requireWorkspacePermission(permission),
  app,
];
const READ = needs({ work_instruction: ["read"] });
const MANAGE = needs({ work_instruction: ["read", "manage"] });
const RUN_READ = [
  runAccess(),
  requireWorkspacePermission({ work_instruction: ["read"] }),
  app,
];
const RUN_WRITE = [
  runAccess(),
  requireWorkspacePermission({ work_instruction: ["read", "run"] }),
  app,
];

const noRead = errorResponse(
  `No workspace access, missing work_instruction:read, or ${APP_OFF}`,
);
const noManage = errorResponse(
  `Missing work_instruction:manage, or ${APP_OFF}`,
);
const noRun = errorResponse(`Missing work_instruction:run, or ${APP_OFF}`);
const notFound = errorResponse(
  "No such work instruction, version or step here",
);
const noSuchRun = errorResponse(
  "No such run in this workspace, or one in a project you can't see",
);
const badField = errorResponse("An invalid field");
const notDraft = errorResponse(
  "The version is not a draft, or the work instruction is archived",
);

const json = <T>(schema: T) =>
  ({
    required: true,
    content: { "application/json": { schema } },
  }) as const;

const LIST = "/{workspaceId}/instructions" as const;
const ONE = `${LIST}/{instructionId}` as const;
const VERSION = `${ONE}/versions/{versionId}` as const;

// --- the register -----------------------------------------------------------

export const listInstructionsRoute = createRoute({
  method: "get",
  operationId: "listWorkInstructions",
  path: LIST,
  tags: TAGS,
  summary: "List work instructions",
  description:
    "The workspace's work instructions, newest first, a page at a time, with their published and draft versions. Archived ones only with status archived. Needs work_instruction:read.",
  middleware: READ,
  request: { params: workspaceParam, query: listInstructionsQuery },
  responses: {
    200: jsonResponse("A page of work instructions", instructionListSchema),
    403: noRead,
  },
});

export const createInstructionRoute = createRoute({
  method: "post",
  operationId: "createWorkInstruction",
  path: LIST,
  tags: TAGS,
  summary: "Create a work instruction",
  description:
    "Creates a work instruction with an empty draft of version 1. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: workspaceParam, body: json(createInstructionBody) },
  responses: {
    201: jsonResponse("The new work instruction", instructionSchema),
    400: badField,
    403: noManage,
  },
});

export const getInstructionRoute = createRoute({
  method: "get",
  operationId: "getWorkInstruction",
  path: ONE,
  tags: TAGS,
  summary: "Get a work instruction",
  description:
    "One work instruction with all its versions, newest first. Get a version for its steps. Needs work_instruction:read.",
  middleware: READ,
  request: { params: instructionParam },
  responses: {
    200: jsonResponse("The work instruction", instructionSchema),
    403: noRead,
    404: notFound,
  },
});

export const updateInstructionRoute = createRoute({
  method: "patch",
  operationId: "updateWorkInstruction",
  path: ONE,
  tags: TAGS,
  summary: "Update a work instruction",
  description:
    "Changes the name, the description or the item. They belong to the instruction, not to a version. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: instructionParam, body: json(updateInstructionBody) },
  responses: {
    200: jsonResponse("The work instruction", instructionSchema),
    400: badField,
    403: noManage,
    404: notFound,
    409: errorResponse("The work instruction is archived"),
  },
});

export const deleteInstructionRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkInstruction",
  path: ONE,
  tags: TAGS,
  summary: "Delete a work instruction",
  description:
    "Deletes one that was never published, with its steps and files. Archive the others. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: instructionParam },
  responses: {
    200: jsonResponse("What was deleted", deletedSchema),
    403: noManage,
    404: notFound,
    409: errorResponse("It has been published"),
  },
});

export const archiveInstructionRoute = createRoute({
  method: "post",
  operationId: "archiveWorkInstruction",
  path: `${ONE}/archive`,
  tags: TAGS,
  summary: "Archive a work instruction",
  description:
    "Puts it away: it is offered for no new work. Work under way keeps its version. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: instructionParam },
  responses: {
    200: jsonResponse("The work instruction", instructionSchema),
    403: noManage,
    404: notFound,
  },
});

export const restoreInstructionRoute = createRoute({
  method: "post",
  operationId: "restoreWorkInstruction",
  path: `${ONE}/restore`,
  tags: TAGS,
  summary: "Restore an archived work instruction",
  description:
    "Brings it back with the versions it had. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: instructionParam },
  responses: {
    200: jsonResponse("The work instruction", instructionSchema),
    403: noManage,
    404: notFound,
  },
});

export const duplicateInstructionRoute = createRoute({
  method: "post",
  operationId: "duplicateWorkInstruction",
  path: `${ONE}/duplicate`,
  tags: TAGS,
  summary: "Duplicate a work instruction",
  description:
    "A new work instruction with a number of its own whose draft starts as a copy of the published version, files included. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: instructionParam, body: json(duplicateInstructionBody) },
  responses: {
    201: jsonResponse("The new work instruction", instructionSchema),
    400: badField,
    403: noManage,
    404: notFound,
  },
});

export const useItemModelRoute = createRoute({
  method: "post",
  operationId: "useWorkInstructionItemModel",
  path: `${ONE}/item-model`,
  tags: TAGS,
  summary: "Use the item's 3D model",
  description:
    "Adds a 3D file of the instruction's item to the instruction's own files, for the 3D views of its steps. The copy shares the stored file; asking again answers the same copy. Needs work_instruction:manage and the right to open the item's file.",
  middleware: MANAGE,
  request: { params: instructionParam, body: json(itemModelBody) },
  responses: {
    201: jsonResponse("The instruction's copy of the file", recordFileSchema),
    403: noManage,
    404: errorResponse("Unknown work instruction, or not a file of its item"),
    409: errorResponse("The work instruction is archived"),
  },
});

export const compareVersionsRoute = createRoute({
  method: "get",
  operationId: "compareWorkInstructionVersions",
  path: `${ONE}/compare`,
  tags: TAGS,
  summary: "Compare two versions",
  description:
    "Every step of the later version with what changed in it, and the removed ones where they were. A draft can be compared by people with work_instruction:manage only. Needs work_instruction:read.",
  middleware: READ,
  request: { params: instructionParam, query: compareQuery },
  responses: {
    200: jsonResponse("What changed", comparisonSchema),
    403: noRead,
    404: notFound,
  },
});

export const instructionUseRoute = createRoute({
  method: "get",
  operationId: "getWorkInstructionUse",
  path: `${ONE}/used-by`,
  tags: TAGS,
  summary: "Get where a work instruction is used",
  description:
    "The routing operations and the tasks that name it, at most 200 of each. Tasks in projects you can't see are left out. Needs work_instruction:read.",
  middleware: READ,
  request: { params: instructionParam },
  responses: {
    200: jsonResponse("Where it is used", instructionUseSchema),
    403: noRead,
    404: notFound,
  },
});

export const listRunsRoute = createRoute({
  method: "get",
  operationId: "listWorkInstructionRuns",
  path: `${ONE}/runs`,
  tags: TAGS,
  summary: "List the runs of a work instruction",
  description:
    "Who went through it, newest first. Runs in projects you can't see are left out. Needs work_instruction:read.",
  middleware: READ,
  request: { params: instructionParam, query: listRunsQuery },
  responses: {
    200: jsonResponse("The newest runs", runListSchema),
    403: noRead,
    404: notFound,
  },
});

// --- versions and steps -----------------------------------------------------

export const createVersionRoute = createRoute({
  method: "post",
  operationId: "createWorkInstructionVersion",
  path: `${ONE}/versions`,
  tags: TAGS,
  summary: "Start a new version",
  description:
    "Makes a draft that starts as a copy of the published version, or of the one you name. One draft at a time. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: instructionParam, body: json(createVersionBody) },
  responses: {
    201: jsonResponse("The draft", versionSchema),
    400: badField,
    403: noManage,
    404: notFound,
    409: errorResponse("There is a draft already, or it is archived"),
  },
});

export const getVersionRoute = createRoute({
  method: "get",
  operationId: "getWorkInstructionVersion",
  path: VERSION,
  tags: TAGS,
  summary: "Get a version with its steps",
  description:
    "The steps in order, with their files and checks. A draft answers 404 without work_instruction:manage. Needs work_instruction:read.",
  middleware: READ,
  request: { params: versionParam },
  responses: {
    200: jsonResponse("The version", versionSchema),
    403: noRead,
    404: notFound,
  },
});

export const discardDraftRoute = createRoute({
  method: "delete",
  operationId: "discardWorkInstructionDraft",
  path: VERSION,
  tags: TAGS,
  summary: "Discard a draft",
  description:
    "Throws a draft version away. Published versions stay. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: versionParam },
  responses: {
    200: jsonResponse("What was deleted", deletedSchema),
    403: noManage,
    404: notFound,
    409: errorResponse("Not a draft, or the only version"),
  },
});

export const publishVersionRoute = createRoute({
  method: "post",
  operationId: "publishWorkInstructionVersion",
  path: `${VERSION}/publish`,
  tags: TAGS,
  summary: "Publish a draft",
  description:
    "Makes the draft the version new work starts with; the one before it is archived. It can't change afterwards. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: versionParam, body: json(publishVersionBody) },
  responses: {
    200: jsonResponse("The work instruction", instructionSchema),
    400: errorResponse(
      "An invalid field, or an electronic signature is needed (code SIGNATURE_REQUIRED, SIGNATURE_MEANING)",
    ),
    403: errorResponse(
      `Missing work_instruction:manage, or ${APP_OFF}, or the signature's password is wrong (SIGNATURE_INVALID) or the caller signs with an API key (SIGNATURE_SESSION_REQUIRED)`,
    ),
    404: notFound,
    409: notDraft,
    422: errorResponse("It has no steps, or a step names a deleted file"),
    429: errorResponse("Too many signature attempts; wait a minute"),
  },
});

const stepWrites = {
  400: badField,
  403: noManage,
  404: notFound,
  409: notDraft,
};

export const addStepRoute = createRoute({
  method: "post",
  operationId: "addWorkInstructionStep",
  path: `${VERSION}/steps`,
  tags: TAGS,
  summary: "Add a step",
  description:
    "Adds a step at the end of a draft. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: versionParam, body: json(createStepBody) },
  responses: {
    201: jsonResponse("The draft with the new step last", versionSchema),
    ...stepWrites,
    422: errorResponse("The instruction is full"),
  },
});

export const orderStepsRoute = createRoute({
  method: "post",
  operationId: "orderWorkInstructionSteps",
  path: `${VERSION}/steps/order`,
  tags: TAGS,
  summary: "Reorder the steps",
  description:
    "Takes every step of the draft once, in the new order. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: versionParam, body: json(orderStepsBody) },
  responses: {
    200: jsonResponse("The draft", versionSchema),
    ...stepWrites,
    409: errorResponse("Not a draft, or the steps changed meanwhile"),
  },
});

export const updateStepRoute = createRoute({
  method: "patch",
  operationId: "updateWorkInstructionStep",
  path: `${VERSION}/steps/{stepId}`,
  tags: TAGS,
  summary: "Update a step",
  description:
    "Changes the fields you send of a step of a draft. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: stepParam, body: json(updateStepBody) },
  responses: { 200: jsonResponse("The draft", versionSchema), ...stepWrites },
});

export const deleteStepRoute = createRoute({
  method: "delete",
  operationId: "deleteWorkInstructionStep",
  path: `${VERSION}/steps/{stepId}`,
  tags: TAGS,
  summary: "Delete a step",
  description: "Takes a step out of a draft. Needs work_instruction:manage.",
  middleware: MANAGE,
  request: { params: stepParam },
  responses: { 200: jsonResponse("The draft", versionSchema), ...stepWrites },
});

// --- the instruction of an operation or a task ------------------------------

const noOperation = errorResponse("No such operation, or one you can't see");
const noTask = errorResponse("No such task, or one you can't see");

export const operationInstructionRoute = createRoute({
  method: "get",
  operationId: "getOperationWorkInstruction",
  path: "/{workspaceId}/operations/{operationId}",
  tags: TAGS,
  summary: "Get the work instruction of an operation",
  description:
    "The instruction in the version the work order was released with, and its open and last finished run. Needs work_order:read and work_instruction:read.",
  middleware: [
    operationAccess(),
    requireWorkspacePermission({
      work_order: ["read"],
      work_instruction: ["read"],
    }),
    app,
  ],
  request: { params: operationParam },
  responses: {
    200: jsonResponse("The instruction and its runs", targetStateSchema),
    403: noRead,
    404: noOperation,
  },
});

export const startOperationRunRoute = createRoute({
  method: "post",
  operationId: "startOperationWorkInstruction",
  path: "/{workspaceId}/operations/{operationId}/runs",
  tags: TAGS,
  summary: "Start the work instruction of an operation",
  description:
    "Starts a run, or returns the one that is open. Needs work_order:read and work_instruction:run.",
  middleware: [
    operationAccess(),
    requireWorkspacePermission({
      work_order: ["read"],
      work_instruction: ["read", "run"],
    }),
    app,
  ],
  request: { params: operationParam, body: json(startOperationRunBody) },
  responses: {
    200: jsonResponse("The run", runSchema),
    400: badField,
    403: noRun,
    404: noOperation,
    409: errorResponse(
      "No instruction here, the order isn't released, the operation is done, or the task is locked",
    ),
  },
});

export const taskInstructionRoute = createRoute({
  method: "get",
  operationId: "getTaskWorkInstruction",
  path: "/{workspaceId}/tasks/{taskId}",
  tags: TAGS,
  summary: "Get the work instruction of a task",
  description:
    "The instruction linked to the task and its open and last finished run. Needs task:read and work_instruction:read.",
  middleware: [
    taskAccess(),
    requireWorkspacePermission({ task: ["read"], work_instruction: ["read"] }),
    app,
  ],
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The instruction and its runs", targetStateSchema),
    403: noRead,
    404: noTask,
  },
});

const TASK_WRITE = [
  taskAccess(),
  requireWorkspacePermission({ task: ["update"], work_instruction: ["read"] }),
  app,
];
const taskWrites = {
  403: errorResponse(
    `Missing task:update, a required instruction without work_order:update, or ${APP_OFF}`,
  ),
  404: errorResponse("No such task or work instruction, or one you can't see"),
  409: errorResponse("The task is locked, or the instruction is archived"),
};

export const linkTaskRoute = createRoute({
  method: "put",
  operationId: "linkTaskWorkInstruction",
  path: "/{workspaceId}/tasks/{taskId}",
  tags: TAGS,
  summary: "Link a work instruction to a task",
  description:
    "Sets the task's work instruction; a task has one at most. With required on, the task can't be completed before someone finished it. Changing a required one needs work_order:update. Needs task:update and work_instruction:read.",
  middleware: TASK_WRITE,
  request: { params: taskParam, body: json(linkTaskBody) },
  responses: {
    200: jsonResponse("The instruction and its runs", targetStateSchema),
    400: badField,
    ...taskWrites,
  },
});

export const unlinkTaskRoute = createRoute({
  method: "delete",
  operationId: "unlinkTaskWorkInstruction",
  path: "/{workspaceId}/tasks/{taskId}",
  tags: TAGS,
  summary: "Take the work instruction off a task",
  description:
    "What was recorded stays. Taking off a required one needs work_order:update. Needs task:update and work_instruction:read.",
  middleware: TASK_WRITE,
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The task's instruction: none", targetStateSchema),
    ...taskWrites,
  },
});

export const startTaskRunRoute = createRoute({
  method: "post",
  operationId: "startTaskWorkInstruction",
  path: "/{workspaceId}/tasks/{taskId}/runs",
  tags: TAGS,
  summary: "Start the work instruction of a task",
  description:
    "Starts a run of the published version, or returns the one that is open. Needs task:read and work_instruction:run.",
  middleware: [
    taskAccess(),
    requireWorkspacePermission({
      task: ["read"],
      work_instruction: ["read", "run"],
    }),
    app,
  ],
  request: { params: taskParam },
  responses: {
    200: jsonResponse("The run", runSchema),
    403: noRun,
    404: noTask,
    409: errorResponse(
      "No instruction here, nothing published, or the task is locked",
    ),
  },
});

// --- runs -------------------------------------------------------------------

export const getRunRoute = createRoute({
  method: "get",
  operationId: "getWorkInstructionRun",
  path: "/{workspaceId}/runs/{runId}",
  tags: TAGS,
  summary: "Get a run",
  description:
    "The steps of the version it started with and the newest answer of each. Needs work_instruction:read.",
  middleware: RUN_READ,
  request: { params: runParam },
  responses: {
    200: jsonResponse("The run", runSchema),
    403: noRead,
    404: noSuchRun,
  },
});

export const discardRunRoute = createRoute({
  method: "delete",
  operationId: "discardWorkInstructionRun",
  path: "/{workspaceId}/runs/{runId}",
  tags: TAGS,
  summary: "Discard an unfinished run",
  description:
    "Deletes it with its answers and photos. Finished runs stay. For the person who started it, or with work_instruction:manage. Needs work_instruction:run.",
  middleware: RUN_WRITE,
  request: { params: runParam },
  responses: {
    200: jsonResponse("What was deleted", deletedSchema),
    403: noRun,
    404: noSuchRun,
    409: errorResponse("The run is finished, or the task is locked"),
  },
});

export const answerStepRoute = createRoute({
  method: "post",
  operationId: "answerWorkInstructionStep",
  path: "/{workspaceId}/runs/{runId}/steps/{stepId}",
  tags: TAGS,
  summary: "Answer a step",
  description:
    "Records an answer, or that a step with no check was read. Answering again adds a new answer; the newest counts and the older ones stay. Needs work_instruction:run.",
  middleware: RUN_WRITE,
  request: { params: runStepParam, body: json(answerStepBody) },
  responses: {
    200: jsonResponse("The run", runSchema),
    400: errorResponse("The answer doesn't fit the step"),
    403: noRun,
    404: noSuchRun,
    409: errorResponse("The run is finished, or the task is locked"),
    422: errorResponse("The idempotency key was used for something else"),
  },
});

export const finishRunRoute = createRoute({
  method: "post",
  operationId: "finishWorkInstructionRun",
  path: "/{workspaceId}/runs/{runId}/finish",
  tags: TAGS,
  summary: "Finish a run",
  description:
    "Closes the run; its answers can't change afterwards. With required steps still open it is refused with the code instruction_steps_open, unless you may supervise work orders (work_order:supervise) and give a reason. Needs work_instruction:run.",
  middleware: RUN_WRITE,
  request: { params: runParam, body: json(finishRunBody) },
  responses: {
    200: jsonResponse("The run", runSchema),
    403: noRun,
    404: noSuchRun,
    409: errorResponse("The task is locked"),
    422: preflightResponses[422],
  },
});
