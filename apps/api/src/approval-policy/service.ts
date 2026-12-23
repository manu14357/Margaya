import type { AppKey } from "@margaya/apps";
import { compareDecimal, isDecimalString } from "@margaya/apps";
import { and, asc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  approvalPolicyTable,
  projectTable,
  taskTable,
} from "../database/schema";
import { isSignatureRequired } from "../signature/service";
import { eligibleApprovers } from "../task-approval/approvers";
import requestApproval from "../task-approval/controllers/request-approval";
import { type Executor, policyApproverIds } from "./members";
import {
  SIGNATURE_NEEDS_OTHER_MESSAGE,
  someoneElseAmong,
} from "./self-approval";

// Approval policies pick approvers; the approval is the record task's
// ordinary approval request (task-approval), so tasks and app records share
// one engine: named approvers, required count, ordered turns, "changes
// requested", withdraw, and the lock while pending.
//
// Contracts other modules call (pinned names):
//   requiredApprovalsFor(executor, { workspaceId, recordType, amount })
//   requestRecordApproval({ workspaceId, recordType, recordId, taskId, ... })
//   registerApprovalRecordType({ type, appKey, hasAmount })

export { type Executor, orderApprovers } from "./members";

// ---------------------------------------------------------------------------
// Record types with approvals

export type ApprovalRecordType = {
  type: string;
  appKey: AppKey;
  /** Whether records carry a total that amount bands compare against. */
  hasAmount: boolean;
};

const approvalTypes = new Map<string, ApprovalRecordType>();

export function registerApprovalRecordType(definition: ApprovalRecordType) {
  approvalTypes.set(definition.type, definition);
}

export function approvalRecordTypes(): ApprovalRecordType[] {
  return [...approvalTypes.values()];
}

export function getApprovalRecordType(type: string) {
  return approvalTypes.get(type);
}

// Engineering change requests (Items app) ask for approval before release.
registerApprovalRecordType({
  type: "change_request",
  appKey: "items",
  hasAmount: false,
});

// ---------------------------------------------------------------------------
// Choosing a policy

export type PolicyCandidate = {
  id: string;
  name: string;
  minAmount: string | null;
  currency: string | null;
  createdAt: Date;
};

/**
 * The policy for a record: among the active policies of its type, the one
 * with the highest amount band at or below the record's total. A policy
 * without a band covers every record, including records without a total;
 * a banded policy never matches a record without one, nor one in another
 * currency. Equal bands: the oldest policy wins, so the answer is stable.
 */
export function choosePolicy<T extends PolicyCandidate>(
  policies: readonly T[],
  amount: string | null | undefined,
  currency: string | null | undefined,
): T | null {
  const total =
    amount !== null && amount !== undefined && isDecimalString(amount)
      ? amount
      : null;
  const matching = policies.filter((policy) => {
    if (policy.minAmount === null) return true;
    if (total === null) return false;
    if (
      policy.currency &&
      currency &&
      policy.currency.toUpperCase() !== currency.toUpperCase()
    ) {
      return false;
    }
    return compareDecimal(total, policy.minAmount, 4) >= 0;
  });
  matching.sort((a, b) => {
    const bandA = a.minAmount ?? "-1";
    const bandB = b.minAmount ?? "-1";
    const byBand = compareDecimal(bandB, bandA, 4);
    return byBand !== 0
      ? byBand
      : a.createdAt.getTime() - b.createdAt.getTime();
  });
  return matching[0] ?? null;
}

export type RequiredApprovals = {
  policyId: string;
  policyName: string;
  /** Members to ask, in order: named people, then the others by name. */
  approverIds: string[];
  /** Approvals needed; null means every approver. */
  requiredCount: number | null;
  ordered: boolean;
};

/**
 * The approvals a record needs under the workspace's policies, or null when
 * no active policy covers it. Approvers are the policy's named people who
 * are still members, plus every member holding one of its roles, the
 * people and the lead of its departments, and the people in its groups
 * (never AI agents). Whether each may approve a given task is checked when the
 * request is made (requestRecordApproval).
 */
export async function requiredApprovalsFor(
  executor: Executor,
  input: {
    workspaceId: string;
    recordType: string;
    amount?: string | number | null;
    currency?: string | null;
  },
): Promise<RequiredApprovals | null> {
  const policies = await executor
    .select({
      id: approvalPolicyTable.id,
      name: approvalPolicyTable.name,
      minAmount: approvalPolicyTable.minAmount,
      currency: approvalPolicyTable.currency,
      createdAt: approvalPolicyTable.createdAt,
      approverUserIds: approvalPolicyTable.approverUserIds,
      approverRoles: approvalPolicyTable.approverRoles,
      approverDepartmentIds: approvalPolicyTable.approverDepartmentIds,
      approverGroupIds: approvalPolicyTable.approverGroupIds,
      requiredCount: approvalPolicyTable.requiredCount,
      ordered: approvalPolicyTable.ordered,
    })
    .from(approvalPolicyTable)
    .where(
      and(
        eq(approvalPolicyTable.workspaceId, input.workspaceId),
        eq(approvalPolicyTable.recordType, input.recordType),
        eq(approvalPolicyTable.active, true),
      ),
    )
    .orderBy(asc(approvalPolicyTable.createdAt));
  const amount =
    typeof input.amount === "number" ? String(input.amount) : input.amount;
  const policy = choosePolicy(policies, amount, input.currency);
  if (!policy) return null;

  return {
    policyId: policy.id,
    policyName: policy.name,
    approverIds: await policyApproverIds(executor, input.workspaceId, policy),
    requiredCount: policy.requiredCount,
    ordered: policy.ordered,
  };
}

// ---------------------------------------------------------------------------
// Asking for approval

export const NO_ELIGIBLE_APPROVER_MESSAGE =
  "The approval policy for this record names nobody who can approve it: each approver must be a workspace member, other than you, who can see the task's project and change its tasks. Ask an admin to update the policy.";

/**
 * Who of the policy's approvers can be asked on the project, in order. The
 * person asking is one of them only when the policy names them and nobody
 * else at all (self-approval.ts, which checks it again when they decide); a
 * signed step still needs a second person. Refused with 409 when nobody can
 * be asked, also when others are named but can't see the project, rather
 * than silently skipped.
 */
export async function askableApprovers(input: {
  workspaceId: string;
  recordType: string;
  projectId: string;
  approverIds: readonly string[];
  requestedBy: string;
}): Promise<string[]> {
  const eligible = await eligibleApprovers(input.projectId, input.approverIds);
  const able = input.approverIds.filter((id) => eligible.has(id));
  const others = able.filter((id) => id !== input.requestedBy);
  if (others.length > 0) return others;
  if (
    able.length === 0 ||
    (await someoneElseAmong(db, input.approverIds, input.requestedBy))
  ) {
    throw new HTTPException(409, { message: NO_ELIGIBLE_APPROVER_MESSAGE });
  }
  if (
    input.recordType === "change_request" &&
    (await isSignatureRequired(input.workspaceId, "change_request"))
  ) {
    throw new HTTPException(409, { message: SIGNATURE_NEEDS_OTHER_MESSAGE });
  }
  return able;
}

export type RecordApprovalResult =
  | { required: false }
  | {
      required: true;
      requestId: string;
      policyId: string;
      approverIds: string[];
    };

/**
 * Opens the approval request a policy requires on the record's task. Returns
 * { required: false } when no policy covers the record, so the caller goes
 * on without approval. The requester is not one of their own approvers
 * unless nobody else can approve (askableApprovers), and approvers who can't approve the task (can't see its project, or may
 * not change its tasks) are left out; when nobody is left the request is
 * refused with 409 rather than silently skipped. The required count is
 * capped at the approvers left. Errors of the approval engine (a pending
 * request already, a locked task) pass through.
 */
export async function requestRecordApproval(input: {
  workspaceId: string;
  recordType: string;
  recordId: string;
  taskId: string;
  requestedBy: string;
  /** Shown to approvers; the record's number and title make a good one. */
  reason: string;
  amount?: string | number | null;
  currency?: string | null;
}): Promise<RecordApprovalResult> {
  const required = await requiredApprovalsFor(db, input);
  if (!required) return { required: false };

  const [task] = await db
    .select({ projectId: taskTable.projectId })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(
        eq(taskTable.id, input.taskId),
        eq(projectTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!task) throw new HTTPException(404, { message: "Task not found" });

  const approverIds = await askableApprovers({
    workspaceId: input.workspaceId,
    recordType: input.recordType,
    projectId: task.projectId,
    approverIds: required.approverIds,
    requestedBy: input.requestedBy,
  });
  const requestId = await requestApproval({
    taskId: input.taskId,
    userId: input.requestedBy,
    approverIds,
    requiredCount: required.requiredCount ?? undefined,
    ordered: required.ordered,
    reason: input.reason,
    policyId: required.policyId,
  });
  return {
    required: true,
    requestId,
    policyId: required.policyId,
    approverIds,
  };
}
