import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { taskSelfApproval } from "../approval-policy/self-approval";
import db from "../database";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  lookupNotFound,
} from "../openapi";
import { requestHiddenTaskProjectIds } from "../project/visibility";
import { isMcpOAuthToken } from "../utils/mcp-oauth-token";
import { isUserSession } from "../utils/require-user-session";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { approverCandidates } from "./approvers";
import {
  getApprovalSettings,
  updateApprovalSettings,
} from "./controllers/approval-settings";
import cancelApproval from "./controllers/cancel-approval";
import decideApproval from "./controllers/decide-approval";
import reopenLockedTask from "./controllers/reopen-task";
import requestApproval from "./controllers/request-approval";
import {
  assertNotChangeRequestInReview,
  isChangeRequestInReview,
} from "./guards";
import {
  loadTaskApprovalView,
  myApprovals,
  projectApprovalSummary,
  taskLockState,
} from "./queries";
import {
  approvalSettingsSchema,
  approvalSummarySchema,
  approverCandidatesSchema,
  myApprovalsSchema,
  taskApprovalsSchema,
} from "./response";
import {
  cancelApprovalBody,
  decideApprovalBody,
  myApprovalsQuery,
  projectIdParam,
  reopenTaskBody,
  requestApprovalBody,
  taskIdParam,
  updateApprovalSettingsBody,
} from "./schema";
import { canDecideNow } from "./state";
import "./subscribers";

// Approval records and lock-on-close. An approval record keeps who approved
// a task, when, with what decision and comment, and the task's state at that
// moment; it is separate from the task's status. It is not an electronic
// signature and makes no record compliant on its own.

const TAG = "Task Approvals";

type ApiKeyContext = {
  permissions?: Record<string, string[]> | null;
  agentRun?: unknown;
  mcpGrantId?: string;
};

export const AGENT_DECISION_MESSAGE =
  "Approval decisions are made by people: AI agents and MCP connections can't decide.";
export const KEY_SCOPE_DECISION_MESSAGE =
  "This API key's scope does not allow changing tasks, so it can't record approval decisions.";

/**
 * A legacy MCP connection token arrives as a plain session, told apart by its
 * prefix (utils/require-user-session.ts).
 */
function isLegacyMcpSession(c: Context): boolean {
  const session = c.get("session") as { token?: string } | null | undefined;
  return isMcpOAuthToken(session?.token);
}

/**
 * A decision is a person's own act. An API key acts as its owner, but an AI
 * agent's run key, an MCP connection (including a legacy connection token),
 * or a key scoped without task:update may not decide.
 */
function assertHumanDecision(c: Context) {
  if (isLegacyMcpSession(c)) {
    throw new HTTPException(403, { message: AGENT_DECISION_MESSAGE });
  }
  const apiKey = c.get("apiKey") as ApiKeyContext | undefined;
  if (!apiKey) return;
  if (apiKey.agentRun || apiKey.mcpGrantId) {
    throw new HTTPException(403, { message: AGENT_DECISION_MESSAGE });
  }
  if (apiKey.permissions && !apiKey.permissions.task?.includes("update")) {
    throw new HTTPException(403, { message: KEY_SCOPE_DECISION_MESSAGE });
  }
}

function isAgentCaller(c: Context): boolean {
  const apiKey = c.get("apiKey") as ApiKeyContext | undefined;
  return Boolean(
    apiKey?.agentRun || apiKey?.mcpGrantId || isLegacyMcpSession(c),
  );
}

async function taskApprovalsResponse(c: Context, taskId: string) {
  const userId = c.get("userId") as string;
  const [view, lock] = await Promise.all([
    loadTaskApprovalView(taskId),
    taskLockState(taskId),
  ]);
  const locked = lock?.locked ?? false;
  const current = view.current;
  const pending = current?.status === "pending" ? current : null;
  const [
    canUpdateTask,
    canUpdateProject,
    canReopen,
    changeRequestRound,
    selfAnswer,
  ] = await Promise.all([
    hasWorkspacePermission(c, { task: ["update"] }),
    pending
      ? hasWorkspacePermission(c, { project: ["update"] })
      : Promise.resolve(false),
    locked
      ? hasWorkspacePermission(c, { locked_task: ["reopen"] })
      : Promise.resolve(false),
    // The routes refuse both there: the round belongs to the change request.
    current ? isChangeRequestInReview(taskId) : Promise.resolve(false),
    pending
      ? Promise.resolve(null)
      : taskSelfApproval(db, { taskId, userId, policyId: null }),
  ]);
  return {
    ...view,
    locked,
    lockedColumnName: locked ? (lock?.columnName ?? null) : null,
    can: {
      request: !locked && !pending && !changeRequestRound && canUpdateTask,
      requestSelf: selfAnswer === "only_you",
      decide:
        !locked &&
        pending !== null &&
        canUpdateTask &&
        !isAgentCaller(c) &&
        canDecideNow(pending.approvers, pending.ordered, userId),
      cancel:
        !locked &&
        pending !== null &&
        !changeRequestRound &&
        (pending.requestedBy?.id === userId || canUpdateProject),
      reopen: locked && canReopen,
    },
  };
}

const getTaskApprovalsRoute = createRoute({
  method: "get",
  operationId: "getTaskApprovals",
  path: "/task/{taskId}",
  tags: [TAG],
  summary: "Get a task's approval records",
  description:
    "Every approval request on the task, newest first, with each approver's decision, comment and time, and which parts of the task (title, description, custom fields, attachments) changed since an approval. Also says whether the task is locked and what the caller may do.",
  middleware: [
    workspaceAccess.fromTaskId("taskId"),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: taskIdParam },
  responses: {
    200: jsonResponse("The task's approval records", taskApprovalsSchema),
    403: errorResponse("No workspace access, or missing task:read permission"),
    404: lookupNotFound("task"),
  },
});

const requestApprovalRoute = createRoute({
  method: "post",
  operationId: "requestTaskApproval",
  path: "/task/{taskId}",
  tags: [TAG],
  summary: "Request approval on a task",
  description:
    'Asks named people to approve the task, with a reason. requiredCount makes it "any N of" the approvers; ordered makes them decide one after another. The task\'s current title, description, custom field values and attachments are recorded so later edits show as changed. Approvers must be people (not AI agents) who can see the project and may change its tasks (task:update), and not the requester. Approvers whose turn it is get a notification.',
  middleware: [
    workspaceAccess.fromTaskId("taskId"),
    requireWorkspacePermission({ task: ["update"] }),
  ] as const,
  request: {
    params: taskIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: requestApprovalBody } },
    },
  },
  responses: {
    200: jsonResponse("The task's approval records", taskApprovalsSchema),
    400: errorResponse(
      "Invalid body, an approver who is not a person in the workspace, can't see the project or may not change its tasks, or the requester as approver",
    ),
    403: errorResponse(
      "No workspace access, or missing task:update permission",
    ),
    404: lookupNotFound("task"),
    409: errorResponse(
      "The task already has a pending request, it is locked, or it is a change request in review",
    ),
  },
});

const decideApprovalRoute = createRoute({
  method: "post",
  operationId: "decideTaskApproval",
  path: "/task/{taskId}/decision",
  tags: [TAG],
  summary: "Record an approval decision",
  description:
    "Records the caller's decision (approved, rejected or changes_requested) with an optional comment on the task's pending request. Only a named approver may decide, for an ordered request only on their turn, and only as themself: an API key acts as its owner, while AI agent runs and MCP connections are refused. The task's state at that moment is kept with the decision. Once enough approve the request is approved; once that can no longer happen it is rejected or changes are requested.",
  middleware: [
    workspaceAccess.fromTaskId("taskId"),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: {
    params: taskIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: decideApprovalBody } },
    },
  },
  responses: {
    200: jsonResponse("The task's approval records", taskApprovalsSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "Not a named approver, no longer allowed to change the project's tasks, an AI agent or MCP connection, or an API key without task:update",
    ),
    404: errorResponse(
      "Unknown task or request, or a task the caller can't see",
    ),
    409: errorResponse(
      "The request is no longer pending, the caller already decided or it is not their turn, the task is locked, or expectedFingerprint no longer matches the task",
    ),
  },
});

const cancelApprovalRoute = createRoute({
  method: "post",
  operationId: "cancelTaskApproval",
  path: "/task/{taskId}/cancel",
  tags: [TAG],
  summary: "Withdraw an approval request",
  description:
    "Withdraws the task's pending request. Allowed to the person who asked, or to someone with project:update. The record is kept as cancelled.",
  middleware: [
    workspaceAccess.fromTaskId("taskId"),
    requireWorkspacePermission({ task: ["update"] }),
  ] as const,
  request: {
    params: taskIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: cancelApprovalBody } },
    },
  },
  responses: {
    200: jsonResponse("The task's approval records", taskApprovalsSchema),
    400: errorResponse("Invalid body"),
    403: errorResponse(
      "Missing task:update, or neither the requester nor allowed to edit the project",
    ),
    404: errorResponse(
      "Unknown task or request, or a task the caller can't see",
    ),
    409: errorResponse(
      "The request is no longer pending, the task is locked, or it is a change request in review",
    ),
  },
});

const reopenTaskRoute = createRoute({
  method: "post",
  operationId: "reopenLockedTask",
  path: "/task/{taskId}/reopen",
  tags: [TAG],
  summary: "Reopen a locked task",
  description:
    "Moves a task out of a column that locks closed tasks into an open column, and records the reason in the task's activity. Needs locked_task:reopen. A target column that requires approval still does.",
  middleware: [
    workspaceAccess.fromTaskId("taskId"),
    requireWorkspacePermission({ locked_task: ["reopen"] }),
  ] as const,
  request: {
    params: taskIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: reopenTaskBody } },
    },
  },
  responses: {
    200: jsonResponse("The task's approval records", taskApprovalsSchema),
    400: errorResponse(
      "Invalid body, or a target that is not an open column of the project",
    ),
    403: errorResponse(
      "No workspace access, or missing locked_task:reopen permission",
    ),
    404: lookupNotFound("task"),
    409: errorResponse(
      "The task is not locked, or the target column requires approval the task lacks",
    ),
  },
});

const projectSummaryRoute = createRoute({
  method: "get",
  operationId: "getProjectApprovalSummary",
  path: "/project/{projectId}/summary",
  tags: [TAG],
  summary: "Get a project's approval states",
  description:
    "One row per task of the project that has an approval request (cancelled ones aside): the newest request's state, whether the task changed since it was approved, and whether it waits on the caller. Tasks without requests are left out.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("Approval states by task", approvalSummarySchema),
    403: errorResponse("No workspace access, or missing task:read permission"),
    404: lookupNotFound("project"),
  },
});

const getSettingsRoute = createRoute({
  method: "get",
  operationId: "getApprovalSettings",
  path: "/project/{projectId}/settings",
  tags: [TAG],
  summary: "Get approval and locking settings",
  description:
    "The project's columns with their settings: requiresApproval (tasks enter only with a current approved approval record) and locksTasks (tasks in a completed or cancelled column are read-only until reopened).",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ project: ["read"] }),
  ] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("The project's settings", approvalSettingsSchema),
    403: errorResponse(
      "No workspace access, or missing project:read permission",
    ),
    404: lookupNotFound("project"),
  },
});

const updateSettingsRoute = createRoute({
  method: "put",
  operationId: "updateApprovalSettings",
  path: "/project/{projectId}/settings",
  tags: [TAG],
  summary: "Update approval and locking settings",
  description:
    "Sets requiresApproval and locksTasks on the listed columns; columns left out keep theirs. Only completed or cancelled columns can lock tasks.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ project: ["update"] }),
  ] as const,
  request: {
    params: projectIdParam,
    body: {
      required: true,
      content: { "application/json": { schema: updateApprovalSettingsBody } },
    },
  },
  responses: {
    200: jsonResponse("The project's settings", approvalSettingsSchema),
    400: errorResponse(
      "Invalid body, a column of another project, or locking an open column",
    ),
    403: errorResponse(
      "No workspace access, or missing project:update permission",
    ),
    404: lookupNotFound("project"),
  },
});

const approverCandidatesRoute = createRoute({
  method: "get",
  operationId: "getApprovalCandidates",
  path: "/project/{projectId}/approvers",
  tags: [TAG],
  summary: "List who may be asked to approve",
  description:
    "The people who may be named as approvers on the project's tasks: workspace members (not AI agents) who can see the project and may change its tasks (task:update, within their project role where one applies). Ids, names and avatars only, sorted by name. The caller is included; a request may not name its requester.",
  middleware: [
    workspaceAccess.fromProject("projectId"),
    requireWorkspacePermission({ task: ["update"] }),
  ] as const,
  request: { params: projectIdParam },
  responses: {
    200: jsonResponse("People who may approve", approverCandidatesSchema),
    403: errorResponse(
      "No workspace access, or missing task:update permission",
    ),
    404: lookupNotFound("project"),
  },
});

const myApprovalsRoute = createRoute({
  method: "get",
  operationId: "getMyApprovals",
  path: "/mine",
  tags: [TAG],
  summary: "List approvals awaiting me",
  description:
    "Pending approval requests in the workspace that wait on the caller's decision now (filter=awaiting, the default) or that the caller asked for (filter=requested), newest first, at most 200. Trashed tasks and projects the caller can't see are left out.",
  middleware: [
    workspaceAccess.fromQuery(),
    requireWorkspacePermission({ task: ["read"] }),
  ] as const,
  request: { query: myApprovalsQuery },
  responses: {
    200: jsonResponse("Pending approval requests", myApprovalsSchema),
    400: errorResponse("Invalid query"),
    403: errorResponse("No workspace access, or missing task:read permission"),
  },
});

const taskApproval = apiRouter()
  .openapi(myApprovalsRoute, async (c) => {
    const { workspaceId, filter } = c.req.valid("query");
    const rows = await myApprovals({
      userId: c.get("userId"),
      workspaceId,
      filter: filter ?? "awaiting",
      hiddenProjectIds: await requestHiddenTaskProjectIds(c),
    });
    return c.json(rows, 200);
  })
  .openapi(getTaskApprovalsRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    return c.json(await taskApprovalsResponse(c, taskId), 200);
  })
  .openapi(requestApprovalRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const body = c.req.valid("json");
    await assertNotChangeRequestInReview(taskId);
    await requestApproval({
      taskId,
      userId: c.get("userId"),
      approverIds: body.approverIds,
      requiredCount: body.requiredCount,
      ordered: body.ordered,
      reason: body.reason,
    });
    return c.json(await taskApprovalsResponse(c, taskId), 200);
  })
  .openapi(decideApprovalRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const body = c.req.valid("json");
    assertHumanDecision(c);
    await decideApproval({
      taskId,
      requestId: body.requestId,
      userId: c.get("userId"),
      decision: body.decision,
      comment: body.comment,
      expectedFingerprint: body.expectedFingerprint,
      userSession: isUserSession(c),
    });
    return c.json(await taskApprovalsResponse(c, taskId), 200);
  })
  .openapi(cancelApprovalRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const { requestId } = c.req.valid("json");
    await assertNotChangeRequestInReview(taskId);
    await cancelApproval({
      taskId,
      requestId,
      userId: c.get("userId"),
      canManage: () => hasWorkspacePermission(c, { project: ["update"] }),
    });
    return c.json(await taskApprovalsResponse(c, taskId), 200);
  })
  .openapi(reopenTaskRoute, async (c) => {
    const { taskId } = c.req.valid("param");
    const body = c.req.valid("json");
    await reopenLockedTask({
      taskId,
      userId: c.get("userId"),
      status: body.status,
      reason: body.reason,
    });
    return c.json(await taskApprovalsResponse(c, taskId), 200);
  })
  .openapi(projectSummaryRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    return c.json(
      await projectApprovalSummary(projectId, c.get("userId")),
      200,
    );
  })
  .openapi(approverCandidatesRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    return c.json(await approverCandidates(projectId), 200);
  })
  .openapi(getSettingsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    return c.json(await getApprovalSettings(projectId), 200);
  })
  .openapi(updateSettingsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { columns } = c.req.valid("json");
    return c.json(
      await updateApprovalSettings({
        projectId,
        userId: c.get("userId"),
        columns,
      }),
      200,
    );
  });

export default taskApproval;
