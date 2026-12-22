import { and, eq } from "drizzle-orm";
import db from "../database";
import { maintenanceOrderTable } from "../database/schema";
import { deleteOrder as deleteMaintenanceOrder } from "../maintenance/orders";
import { deleteOrder as deletePurchaseOrder } from "../purchase-order/lifecycle";
import { deleteQuote } from "../sales-quote/lifecycle";
import { deleteJob } from "../service-job/lifecycle";
import { deleteOrder as deleteWorkOrder } from "../work-order/edit";
import { ChangeError } from "./changes";
import type { AgentApi } from "./credential";
import type { RecordUndoer } from "./record-changes";

// Taking back a draft an agent made. The routes that delete purchase orders,
// quotes, service jobs and maintenance orders need their delete right, which
// members don't have; but whoever may create a draft may take back that one
// draft while nobody has touched it (checked by undoRecordChange just before).
// The same functions as the routes run, so a draft that moved on is still
// refused by them.

export function draftUndoer(input: {
  api: AgentApi;
  agentUserId: string;
}): RecordUndoer {
  const userId = input.agentUserId;
  return {
    agentUserId: userId,
    remove: async ({ workspaceId, recordType, recordId }) => {
      switch (recordType) {
        case "work_order":
          await deleteWorkOrder({ workspaceId, userId, orderId: recordId });
          return;
        case "purchase_order":
          await deletePurchaseOrder({ workspaceId, userId, orderId: recordId });
          return;
        case "sales_quote":
          await deleteQuote({ workspaceId, userId, quoteId: recordId });
          return;
        case "service_job":
          await deleteJob({ workspaceId, userId, jobId: recordId });
          return;
        case "maintenance_order": {
          const [order] = await db
            .select()
            .from(maintenanceOrderTable)
            .where(
              and(
                eq(maintenanceOrderTable.id, recordId),
                eq(maintenanceOrderTable.workspaceId, workspaceId),
              ),
            );
          if (order) await deleteMaintenanceOrder(order, userId);
          return;
        }
        case "quality_issue": {
          const result = await input.api(
            "DELETE",
            `/quality/issue/${encodeURIComponent(recordId)}`,
          );
          if (!result.ok) throw new ChangeError(result.message, result.status);
        }
      }
    },
  };
}
