import { eq } from "drizzle-orm";
import db from "../database";
import {
  purchaseOrderTable,
  taskApprovalRequestTable,
} from "../database/schema";
import { onOrder } from "./action";
import { leaveApproval, staleApprovals } from "./approval";
import { releaseProblems, writeRelease } from "./release";

// What an approval decision does to its order: approved releases it, every
// other end sends it back. Only the request the order itself opened counts,
// never another one on the same task.

/** Releases the order its approval covers, or sends it back. */
export async function onApprovalEnded(data: {
  requestId?: string;
  userId?: string | null;
  outcome: string;
}): Promise<void> {
  const { requestId } = data;
  if (!requestId) return;
  const [found] = await db
    .select({
      orderId: purchaseOrderTable.id,
      workspaceId: purchaseOrderTable.workspaceId,
      requestedBy: taskApprovalRequestTable.requestedBy,
    })
    .from(purchaseOrderTable)
    .innerJoin(
      taskApprovalRequestTable,
      eq(taskApprovalRequestTable.id, purchaseOrderTable.approvalRequestId),
    )
    .where(eq(purchaseOrderTable.approvalRequestId, requestId))
    .limit(1);
  if (!found) return;
  const decidedBy = data.userId ?? null;
  await onOrder(
    { ...found, userId: decidedBy },
    "order_approval_ended",
    async (order, lines, context) => {
      if (
        order.status !== "in_approval" ||
        order.approvalRequestId !== requestId
      ) {
        return;
      }
      if (data.outcome !== "approved") {
        await leaveApproval(
          context,
          order,
          decidedBy,
          `approval_${data.outcome}`,
        );
        return;
      }
      // The supplier may have been turned off while people decided.
      const blocks = (await releaseProblems(context.tx, order, lines)).filter(
        (problem) => problem.severity === "block",
      );
      if (blocks.length > 0) {
        await leaveApproval(context, order, decidedBy, "release_stopped", {
          problems: blocks.map((problem) => problem.code),
        });
        return;
      }
      await writeRelease(context, {
        before: order,
        lines,
        userId: found.requestedBy,
        approved: true,
      });
    },
  );
}

/** Settles orders whose approval ended while no instance was listening. */
export async function settleStaleApprovals(now: Date): Promise<number> {
  const rows = await staleApprovals(new Date(now.getTime() - 15 * 60 * 1000));
  let settled = 0;
  for (const row of rows) {
    if (row.outcome === "pending") continue;
    if (row.requestId && row.outcome) {
      await onApprovalEnded({ requestId: row.requestId, outcome: row.outcome });
    } else {
      // The request was never opened, or its task is gone.
      await onOrder(
        { workspaceId: row.workspaceId, orderId: row.id, userId: null },
        "order_approval_lost",
        async (order, _, context) => {
          if (order.status !== "in_approval" || order.approvalRequestId) return;
          await leaveApproval(context, order, null, "approval_lost");
        },
      );
    }
    settled += 1;
  }
  return settled;
}
