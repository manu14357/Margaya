import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { requireWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  createPolicy,
  deletePolicy,
  listPolicies,
  updatePolicy,
} from "./policies";
import {
  approvalPolicyListSchema,
  approvalPolicySchema,
  deletedPolicySchema,
} from "./response";
import {
  createPolicyBody,
  policyParam,
  updatePolicyBody,
  workspaceParam,
} from "./schema";

// Approval policies (tag "Approval policies"): which records need approval
// and who approves them. Settings → Workspace → Approvals. Mounted under
// /workspace. The approval itself runs on the record's task (task-approval).

const TAGS = ["Approval policies"];

const listRoute = createRoute({
  method: "get",
  operationId: "listApprovalPolicies",
  path: "/{workspaceId}/approval-policies",
  tags: TAGS,
  summary: "List approval policies",
  description:
    "Every approval policy of the workspace, and the record types that can have one. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The policies", approvalPolicyListSchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const createPolicyRoute = createRoute({
  method: "post",
  operationId: "createApprovalPolicy",
  path: "/{workspaceId}/approval-policies",
  tags: TAGS,
  summary: "Create an approval policy",
  description:
    "Records of the type (at or above minAmount, when set) then need approval by the named members, every member holding one of the roles, the people of the departments and the people in the groups (any one of a group may approve; the requester never approves their own record). With several policies for a type, a record uses the one with the highest amount at or below its total. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: workspaceParam,
    body: {
      required: true,
      content: { "application/json": { schema: createPolicyBody } },
    },
  },
  responses: {
    200: jsonResponse("The new policy", approvalPolicySchema),
    400: errorResponse(
      "An unknown record type or role, an approver who is not a member, no approver, an amount on a type without totals, or more approvals than approvers",
    ),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
  },
});

const updatePolicyRoute = createRoute({
  method: "patch",
  operationId: "updateApprovalPolicy",
  path: "/{workspaceId}/approval-policies/{policyId}",
  tags: TAGS,
  summary: "Update an approval policy",
  description:
    "Changes the fields sent. Requests already open keep the approvers they asked. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: {
    params: policyParam,
    body: {
      required: true,
      content: { "application/json": { schema: updatePolicyBody } },
    },
  },
  responses: {
    200: jsonResponse("The policy", approvalPolicySchema),
    400: errorResponse("The policy would break one of the create rules"),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
    404: errorResponse("No such policy in the workspace"),
  },
});

const deletePolicyRoute = createRoute({
  method: "delete",
  operationId: "deleteApprovalPolicy",
  path: "/{workspaceId}/approval-policies/{policyId}",
  tags: TAGS,
  summary: "Delete an approval policy",
  description:
    "Records the policy covered no longer need its approval; requests already open stay as they are. Needs workspace:manage_settings.",
  middleware: [
    workspaceAccess.fromParam(),
    requireWorkspacePermission({ workspace: ["manage_settings"] }),
  ] as const,
  request: { params: policyParam },
  responses: {
    200: jsonResponse("Deleted", deletedPolicySchema),
    403: errorResponse(
      "No workspace access, or missing workspace:manage_settings",
    ),
    404: errorResponse("No such policy in the workspace"),
  },
});

const approvalPolicy = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(listRoute, async (c) =>
    c.json(await listPolicies(c.get("workspaceId")), 200),
  )
  .openapi(createPolicyRoute, async (c) =>
    c.json(
      await createPolicy({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        ...c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(updatePolicyRoute, async (c) =>
    c.json(
      await updatePolicy({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        policyId: c.req.valid("param").policyId,
        patch: c.req.valid("json"),
      }),
      200,
    ),
  )
  .openapi(deletePolicyRoute, async (c) =>
    c.json(
      await deletePolicy({
        workspaceId: c.get("workspaceId"),
        userId: c.get("userId"),
        policyId: c.req.valid("param").policyId,
      }),
      200,
    ),
  );

export default approvalPolicy;
