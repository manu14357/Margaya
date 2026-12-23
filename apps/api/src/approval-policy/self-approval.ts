import { and, eq, inArray, ne, sql } from "drizzle-orm";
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
import { recordEvent } from "../record-event";
import type { SignatureKind } from "../signature/kinds";
import { requiredKinds } from "../signature/service";
import { eligibleApprovers } from "../task-approval/approvers";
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

/** The history row (record_event) of an approval of one's own work. */
export const SELF_APPROVED_ACTION = "self_approved";

/** Whether the person may approve their own work, or why not. */
export type SelfApproval = "only_you" | "someone_else" | "signature";

export const SIGNATURE_NEEDS_OTHER_MESSAGE =
  "This workspace asks for an electronic signature here, so a second person has to approve it. Ask an admin to give someone else the right to approve, or to turn the signature off.";

/** Whether someone other than `userId` holds every right in `needed`. */
async function someoneElseMay(
  executor: Executor,
  workspaceId: string,
  userId: string,
  needed: Record<string, readonly string[]>,
): Promise<boolean> {
  const others = (await memberIdsWith(workspaceId, needed, executor)).filter(
    (id) => id !== userId,
  );
  if (others.length === 0) return false;
  const [person] = await executor
    .select({ id: userTable.id })
    .from(userTable)
    .where(
      and(
        inArray(userTable.id, others),
        // An AI agent never approves, and a banned person can't sign in.
        sql`${userTable.kind} <> 'agent'`,
        sql`${userTable.banned} is not true`,
      ),
    )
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
  if (await someoneElseMay(executor, workspaceId, userId, needed)) {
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
 * For approvals that run on a task: whether the person who asked may decide
 * themself. `policyId` is the policy that asked; without one (or once it is
 * deleted) anyone who may approve on the task's project counts, and only a
 * change request's task qualifies: on a plain task approval is a choice.
 */
export async function taskSelfApproval(
  executor: Executor,
  input: { taskId: string; userId: string; policyId: string | null },
): Promise<SelfApproval> {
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
  if (!policy && !task.changeRequestId) return "someone_else";
  const others = (
    policy
      ? await policyApproverIds(executor, task.workspaceId, policy)
      : (
          await executor
            .select({ id: workspaceUserTable.userId })
            .from(workspaceUserTable)
            .where(
              and(
                eq(workspaceUserTable.workspaceId, task.workspaceId),
                ne(workspaceUserTable.userId, input.userId),
              ),
            )
        ).map((member) => member.id)
  ).filter((id) => id !== input.userId);
  if ((await eligibleApprovers(task.projectId, others, executor)).size > 0) {
    return "someone_else";
  }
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
): Promise<void> {
  await recordEvent(tx, {
    workspaceId: record.workspaceId,
    recordType: record.recordType,
    recordId: record.recordId,
    action: SELF_APPROVED_ACTION,
    actorId: userId,
  });
}

/** The audit entry, once the approval is stored. */
export function auditSelfApproval(
  record: SelfApproved,
  userId: string,
): Promise<void> {
  return trackAudit(() =>
    recordAudit({
      workspaceId: record.workspaceId,
      action: "approval_policy.self_approved",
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
