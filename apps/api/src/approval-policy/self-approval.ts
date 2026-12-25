import { isGuestRole } from "@margaya/permissions";
import { and, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { recordAudit, trackAudit } from "../audit-log/record";
import {
  approvalPolicyTable,
  changeRequestTable,
  projectTable,
  recordTaskLinkTable,
  taskTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { usersWhoCanSeeProject } from "../project/visibility";
import { recordEvent } from "../record-event";
import type { SignatureKind } from "../signature/kinds";
import { requiredKinds } from "../signature/service";
import { canStillAct } from "../utils/can-still-act";
import { memberIdsWith } from "../utils/member-ids-with";
import { type Executor, policyApproverIds } from "./members";

// Four eyes, and what happens when there are only two. Nobody approves what
// they entered themselves while someone else in the workspace may approve
// it. When nobody else may, waiting for a second person would stop the work
// for good, so the person approves it alone, and the history and the audit
// log say so. The question is asked again inside the transaction of the
// decision: the rule is back the moment a second person has the right.
//
// Where the workspace asks for an electronic signature on the step, the rule
// stays strict: a signed approval of one's own work proves nothing.

/** The history rows (record_event) of a step taken on one's own work. */
export type AloneStep = "self_approved" | "self_voided";

/** Whether the person may approve their own work, or why not. */
export type SelfApproval = "only_you" | "someone_else" | "signature";

export const POLICY_CHANGED_MESSAGE =
  "The approval policy that asked for this was changed or deleted, and no longer names you. Withdraw the request and send it again.";

export const SELF_NEEDS_SESSION_MESSAGE =
  "Approve your own work signed in as yourself: an API key or a connection can't.";

export const SIGNATURE_NEEDS_OTHER_MESSAGE =
  "This workspace asks for an electronic signature here, so a second person has to approve it. Ask an admin to give someone else the right to approve, or to turn the signature off.";

/**
 * Whether a person other than `userId` is among these members. Holding the
 * right is what counts, never whether they can see the project or are asked:
 * someone could otherwise move their work where nobody else can look and
 * approve it alone.
 */
export async function someoneElseAmong(
  executor: Executor,
  memberIds: readonly string[],
  userId: string,
): Promise<boolean> {
  const others = memberIds.filter((id) => id !== userId);
  if (others.length === 0) return false;
  const [person] = await executor
    .select({ id: userTable.id })
    .from(userTable)
    .where(and(inArray(userTable.id, others), canStillAct))
    .limit(1);
  return Boolean(person);
}

/** For steps guarded by a workspace right (bills, documents, expenses). */
export async function selfApproval(
  executor: Executor,
  input: {
    workspaceId: string;
    userId: string;
    /** The right the step needs, for example { supplier_bill: ["approve"] }. */
    needed: Record<string, readonly string[]>;
    signatureKind?: SignatureKind;
  },
): Promise<SelfApproval> {
  const { workspaceId, userId, needed, signatureKind } = input;
  const holders = await memberIdsWith(workspaceId, needed, executor);
  if (await someoneElseAmong(executor, holders, userId)) {
    return "someone_else";
  }
  if (
    signatureKind &&
    (await requiredKinds(workspaceId, executor)).includes(signatureKind)
  ) {
    return "signature";
  }
  return "only_you";
}

/** Refuses (403) an approval of one's own work unless nobody else may. */
export async function assertSelfApproval(
  executor: Executor,
  input: Parameters<typeof selfApproval>[1] & { refusal: string },
): Promise<void> {
  const answer = await selfApproval(executor, input);
  if (answer === "only_you") return;
  throw new HTTPException(403, {
    message:
      answer === "signature" ? SIGNATURE_NEEDS_OTHER_MESSAGE : input.refusal,
  });
}

/**
 * The members who may change tasks. Members and admins count whether or not
 * they can see the project; an outside guest only in a project they were
 * invited to, since a guest has no part in anything else here.
 */
async function taskEditors(
  executor: Executor,
  workspaceId: string,
  projectId: string,
): Promise<string[]> {
  const ids = await memberIdsWith(workspaceId, { task: ["update"] }, executor);
  if (ids.length === 0) return ids;
  const members = await executor
    .select({ id: workspaceUserTable.userId, role: workspaceUserTable.role })
    .from(workspaceUserTable)
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        inArray(workspaceUserTable.userId, ids),
      ),
    );
  const guests = members.filter((member) => isGuestRole(member.role));
  const invited = await usersWhoCanSeeProject(
    projectId,
    guests.map((guest) => guest.id),
    executor,
  );
  return members
    .filter((member) => !isGuestRole(member.role) || invited.has(member.id))
    .map((member) => member.id);
}

/**
 * For approvals that run on a task: whether the person who asked may decide
 * themself. `policyId` is the policy that asked, as it stands now: whoever
 * else it names holds the right. Without a policy only a change request's
 * task qualifies, and everyone in the workspace who may change tasks holds
 * the right (taskEditors). no_policy: the policy is gone or no longer names the person, or
 * it is a plain task, where approval is a choice.
 */
export async function taskSelfApproval(
  executor: Executor,
  input: { taskId: string; userId: string; policyId: string | null },
): Promise<SelfApproval | "no_policy"> {
  const [task] = await executor
    .select({
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
      changeRequestId: changeRequestTable.id,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(changeRequestTable, eq(changeRequestTable.taskId, taskTable.id))
    .where(eq(taskTable.id, input.taskId))
    .limit(1);
  if (!task) return "someone_else";
  const [policy] = input.policyId
    ? await executor
        .select()
        .from(approvalPolicyTable)
        .where(eq(approvalPolicyTable.id, input.policyId))
        .limit(1)
    : [];
  if (!policy && !task.changeRequestId) return "no_policy";
  const holders = policy
    ? await policyApproverIds(executor, task.workspaceId, policy)
    : await taskEditors(executor, task.workspaceId, task.projectId);
  if (await someoneElseAmong(executor, holders, input.userId)) {
    return "someone_else";
  }
  if (!holders.includes(input.userId)) return "no_policy";
  if (
    task.changeRequestId &&
    (await requiredKinds(task.workspaceId, executor)).includes("change_request")
  ) {
    return "signature";
  }
  return "only_you";
}

/** What was approved alone, for its history and the audit log. */
export type SelfApproved = {
  workspaceId: string;
  recordType: string;
  recordId: string;
  label: string | null;
  projectId?: string | null;
};

/** The record a task approves: its change request, or what it was made from. */
export async function approvedRecordOf(
  executor: Executor,
  taskId: string,
): Promise<SelfApproved | null> {
  const [row] = await executor
    .select({
      workspaceId: projectTable.workspaceId,
      projectId: taskTable.projectId,
      title: taskTable.title,
      changeRequestId: changeRequestTable.id,
      number: changeRequestTable.number,
      recordType: recordTaskLinkTable.recordType,
      recordId: recordTaskLinkTable.recordId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .leftJoin(changeRequestTable, eq(changeRequestTable.taskId, taskTable.id))
    .leftJoin(
      recordTaskLinkTable,
      and(
        eq(recordTaskLinkTable.taskId, taskTable.id),
        eq(recordTaskLinkTable.role, "created_from"),
      ),
    )
    .where(eq(taskTable.id, taskId))
    .limit(1);
  if (!row) return null;
  const { workspaceId, projectId } = row;
  if (row.changeRequestId) {
    return {
      workspaceId,
      projectId,
      recordType: "change_request",
      recordId: row.changeRequestId,
      label: row.number,
    };
  }
  if (!row.recordType || !row.recordId) return null;
  return {
    workspaceId,
    projectId,
    recordType: row.recordType,
    recordId: row.recordId,
    label: row.title,
  };
}

/** Writes the history row, in the transaction of the approval. */
export async function writeSelfApproval(
  tx: Parameters<typeof recordEvent>[0],
  record: SelfApproved,
  userId: string,
  step: AloneStep = "self_approved",
): Promise<void> {
  await recordEvent(tx, {
    workspaceId: record.workspaceId,
    recordType: record.recordType,
    recordId: record.recordId,
    action: step,
    actorId: userId,
  });
}

/** The audit entry, once the approval is stored. */
export function auditSelfApproval(
  record: SelfApproved,
  userId: string,
  step: AloneStep = "self_approved",
): Promise<void> {
  return trackAudit(() =>
    recordAudit({
      workspaceId: record.workspaceId,
      action: `approval_policy.${step}`,
      target: {
        type: record.recordType,
        id: record.recordId,
        label: record.label,
      },
      metadata: record.projectId ? { projectId: record.projectId } : null,
      actor: { userId },
    }),
  );
}
