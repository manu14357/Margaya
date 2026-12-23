import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Settings → Approvals: which records need approval, and who approves.

type ListApi =
  (typeof client)["workspace"][":workspaceId"]["approval-policies"];
type PolicyApi = ListApi[":policyId"];

export type ApprovalPolicyList = InferResponseType<ListApi["$get"], 200>;
export type ApprovalPolicy = ApprovalPolicyList["policies"][number];
export type ApprovalRecordType = ApprovalPolicyList["recordTypes"][number];
export type CreateApprovalPolicyInput = InferRequestType<
  ListApi["$post"]
>["json"];
export type UpdateApprovalPolicyInput = InferRequestType<
  PolicyApi["$patch"]
>["json"];

async function ok(response: Response) {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
}

export async function listApprovalPolicies(
  workspaceId: string,
): Promise<ApprovalPolicyList> {
  const response = await client.workspace[":workspaceId"][
    "approval-policies"
  ].$get({ param: { workspaceId } });
  await ok(response);
  return (await response.json()) as ApprovalPolicyList;
}

export async function createApprovalPolicy(
  workspaceId: string,
  json: CreateApprovalPolicyInput,
) {
  const response = await client.workspace[":workspaceId"][
    "approval-policies"
  ].$post({ param: { workspaceId }, json });
  await ok(response);
  return (await response.json()) as ApprovalPolicy;
}

export async function updateApprovalPolicy(
  workspaceId: string,
  policyId: string,
  json: UpdateApprovalPolicyInput,
) {
  const response = await client.workspace[":workspaceId"]["approval-policies"][
    ":policyId"
  ].$patch({ param: { workspaceId, policyId }, json });
  await ok(response);
  return (await response.json()) as ApprovalPolicy;
}

export async function deleteApprovalPolicy(
  workspaceId: string,
  policyId: string,
) {
  const response = await client.workspace[":workspaceId"]["approval-policies"][
    ":policyId"
  ].$delete({ param: { workspaceId, policyId } });
  await ok(response);
}
