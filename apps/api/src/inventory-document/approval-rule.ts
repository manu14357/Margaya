import { eq } from "drizzle-orm";
import { requiredApprovalsFor } from "../approval-policy/service";
import { taskApprovalRequestTable } from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { ADJUSTMENT_APPROVAL_TYPE } from "../inventory/types";
import type { PostingProblem } from "../utils/posting";
import type { DocumentRow } from "./lines";

// Whether an approval still stands between a document and its posting. Only
// adjustments have policies, and they carry no amount: Inventory keeps no
// money, so a policy with an amount band never covers one.

/** The status of the request the last submit opened, or null. */
export async function approvalStatusOf(
  executor: Executor,
  document: Pick<DocumentRow, "approvalRequestId">,
): Promise<string | null> {
  if (!document.approvalRequestId) return null;
  const [request] = await executor
    .select({ status: taskApprovalRequestTable.status })
    .from(taskApprovalRequestTable)
    .where(eq(taskApprovalRequestTable.id, document.approvalRequestId))
    .limit(1);
  return request?.status ?? null;
}

export async function approvalProblem(
  executor: Executor,
  document: Pick<
    DocumentRow,
    "workspaceId" | "kind" | "status" | "approvalRequestId"
  >,
): Promise<PostingProblem | null> {
  if (document.kind !== "adjustment") return null;
  const required = await requiredApprovalsFor(executor, {
    workspaceId: document.workspaceId,
    recordType: ADJUSTMENT_APPROVAL_TYPE,
  });
  if (!required) return null;
  // Only while the content is locked does an approval cover it.
  if (document.status !== "in_approval") {
    return {
      code: "approval_required",
      severity: "block",
      message: "This adjustment needs approval. Send it for approval first.",
      values: { policy: required.policyName },
    };
  }
  if ((await approvalStatusOf(executor, document)) === "approved") return null;
  return {
    code: "approval_pending",
    severity: "block",
    message: "This adjustment still waits for approval.",
    values: { policy: required.policyName },
  };
}
