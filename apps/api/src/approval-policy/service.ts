import type { AppKey } from "@margaya/apps";
import { compareDecimal, isDecimalString } from "@margaya/apps";
import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  approvalPolicyTable,
  projectTable,
  taskTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { departmentMemberIds } from "../people/service";
import { eligibleApprovers } from "../task-approval/approvers";
import requestApproval from "../task-approval/controllers/request-approval";
import { splitRoles } from "../utils/role-ceiling";
import { groupMemberIds } from "../workspace-group/service";

// Approval policies pick approvers; the approval is the record task's
// ordinary approval request (task-approval), so tasks and app records share
// one engine: named approvers, required count, ordered turns, "changes
// requested", withdraw, and the lock while pending.
//
// Contracts other modules call (pinned names):
//   requiredApprovalsFor(executor, { workspaceId, recordType, amount })
//   requestRecordApproval({ workspaceId, recordType, recordId, taskId, ... })
//   registerApprovalRecordType({ type, appKey, hasAmount })

export type Executor =
  | typeof db
  | Parameters<Parameters<typeof db.transaction>[0]>[0];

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

/** Named people first (in the policy's order), then everyone else by name. */
export function orderApprovers(
  userIds: readonly string[],
  roleHolders: readonly { id: string; name: string }[],
): string[] {
  const out: string[] = [];
  for (const id of userIds) if (!out.includes(id)) out.push(id);
  const sorted = [...roleHolders].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  for (const holder of sorted) {
    if (!out.includes(holder.id)) out.push(holder.id);
  }
  return out;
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

  const members = await executor
    .select({
      id: workspaceUserTable.userId,
      name: userTable.name,
      role: workspaceUserTable.role,
    })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, input.workspaceId),
        sql`${userTable.kind} <> 'agent'`,
      ),
    );
  const memberIds = new Set(members.map((member) => member.id));
  const roles = new Set(policy.approverRoles);
  const inDepartment = new Set(
    await departmentMemberIds(
      executor,
      input.workspaceId,
      policy.approverDepartmentIds,
    ),
  );
  const inGroup = new Set(
    await groupMemberIds(executor, input.workspaceId, policy.approverGroupIds),
  );
  const others = members.filter(
    (member) =>
      inDepartment.has(member.id) ||
      inGroup.has(member.id) ||
      splitRoles(member.role).some((role) => roles.has(role)),
  );
  return {
    policyId: policy.id,
    policyName: policy.name,
    approverIds: orderApprovers(
      policy.approverUserIds.filter((id) => memberIds.has(id)),
      others,
    ),
    requiredCount: policy.requiredCount,
    ordered: policy.ordered,
  };
}

// ---------------------------------------------------------------------------
// Asking for approval

export const NO_ELIGIBLE_APPROVER_MESSAGE =
  "The approval policy for this record names nobody who can approve it: each approver must be a workspace member, other than you, who can see the task's project and change its tasks. Ask an admin to update the policy.";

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
 * on without approval. The requester is never one of their own approvers,
 * and approvers who can't approve the task (can't see its project, or may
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

  const candidates = required.approverIds.filter(
    (id) => id !== input.requestedBy,
  );
  const eligible = await eligibleApprovers(task.projectId, candidates);
  const approverIds = candidates.filter((id) => eligible.has(id));
  if (approverIds.length === 0) {
    throw new HTTPException(409, { message: NO_ELIGIBLE_APPROVER_MESSAGE });
  }
  const requestId = await requestApproval({
    taskId: input.taskId,
    userId: input.requestedBy,
    approverIds,
    requiredCount: required.requiredCount ?? undefined,
    ordered: required.ordered,
    reason: input.reason,
  });
  return {
    required: true,
    requestId,
    policyId: required.policyId,
    approverIds,
  };
}
