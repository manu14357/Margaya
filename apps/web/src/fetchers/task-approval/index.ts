import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Approval records and lock-on-close (API: /task-approval). One module, as
// every request shares the same error handling.

const api = client["task-approval"];

async function ok<T>(response: {
  ok: boolean;
  status: number;
  text: () => Promise<string>;
  json: () => Promise<T>;
}): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return response.json();
}

export type TaskApprovals = InferResponseType<
  (typeof api.task)[":taskId"]["$get"],
  200
>;
export type ApprovalRequest = NonNullable<TaskApprovals["current"]>;
export type ApprovalApprover = ApprovalRequest["approvers"][number];
export type ApprovalSummaryRow = InferResponseType<
  (typeof api.project)[":projectId"]["summary"]["$get"],
  200
>[number];
export type ApprovalSettings = InferResponseType<
  (typeof api.project)[":projectId"]["settings"]["$get"],
  200
>;
export type MyApproval = InferResponseType<typeof api.mine.$get, 200>[number];
export type ApprovalCandidate = InferResponseType<
  (typeof api.project)[":projectId"]["approvers"]["$get"],
  200
>[number];
export type RequestApprovalInput = InferRequestType<
  (typeof api.task)[":taskId"]["$post"]
>["json"];
export type ApprovalDecision = InferRequestType<
  (typeof api.task)[":taskId"]["decision"]["$post"]
>["json"]["decision"];
export type ApprovalSettingsInput = InferRequestType<
  (typeof api.project)[":projectId"]["settings"]["$put"]
>["json"]["columns"];

export function getTaskApprovals(taskId: string) {
  return api.task[":taskId"]
    .$get({ param: { taskId } })
    .then((response) => ok<TaskApprovals>(response));
}

export function requestTaskApproval(
  taskId: string,
  json: RequestApprovalInput,
) {
  return api.task[":taskId"]
    .$post({ param: { taskId }, json })
    .then((response) => ok<TaskApprovals>(response));
}

export function decideTaskApproval(
  taskId: string,
  json: {
    requestId: string;
    decision: ApprovalDecision;
    comment?: string;
    expectedFingerprint?: string;
  },
) {
  return api.task[":taskId"].decision
    .$post({ param: { taskId }, json })
    .then((response) => ok<TaskApprovals>(response));
}

export function cancelTaskApproval(taskId: string, requestId: string) {
  return api.task[":taskId"].cancel
    .$post({ param: { taskId }, json: { requestId } })
    .then((response) => ok<TaskApprovals>(response));
}

export function reopenLockedTask(
  taskId: string,
  json: { status: string; reason: string },
) {
  return api.task[":taskId"].reopen
    .$post({ param: { taskId }, json })
    .then((response) => ok<TaskApprovals>(response));
}

export function getProjectApprovalSummary(projectId: string) {
  return api.project[":projectId"].summary
    .$get({ param: { projectId } })
    .then((response) => ok<ApprovalSummaryRow[]>(response));
}

export function getApprovalCandidates(projectId: string) {
  return api.project[":projectId"].approvers
    .$get({ param: { projectId } })
    .then((response) => ok<ApprovalCandidate[]>(response));
}

export function getApprovalSettings(projectId: string) {
  return api.project[":projectId"].settings
    .$get({ param: { projectId } })
    .then((response) => ok<ApprovalSettings>(response));
}

export function updateApprovalSettings(
  projectId: string,
  columns: ApprovalSettingsInput,
) {
  return api.project[":projectId"].settings
    .$put({ param: { projectId }, json: { columns } })
    .then((response) => ok<ApprovalSettings>(response));
}

export function getMyApprovals(
  workspaceId: string,
  filter: "awaiting" | "requested",
) {
  return api.mine
    .$get({ query: { workspaceId, filter } })
    .then((response) => ok<MyApproval[]>(response));
}
