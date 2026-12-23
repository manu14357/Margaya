import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import {
  SUPPLIER_RETURN_RECORD_TYPE,
  type SupplierReturnEventData,
} from "./types";

// The audit log keeps shipping, cancelling and reopening a supplier return:
// ids, the number and the status, never a quantity or a reason. The live
// hint goes out as PURCHASING_CHANGED (purchasing/subscribers.ts).

const AUDITED = {
  "supplier_return.shipped": "supplier_return.shipped",
  "supplier_return.unshipped": "supplier_return.unshipped",
  "supplier_return.cancelled": "supplier_return.cancelled",
  "supplier_return.reopened": "supplier_return.reopened",
} as const satisfies Record<string, AuditAction>;

for (const [eventName, action] of Object.entries(AUDITED)) {
  void subscribeToEvent<SupplierReturnEventData>(eventName, async (data) => {
    if (!data?.workspaceId || !data.returnId) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: {
          type: SUPPLIER_RETURN_RECORD_TYPE,
          id: data.returnId,
          label: data.number,
        },
        metadata: {
          supplierId: data.supplierId,
          purchaseOrderId: data.purchaseOrderId,
          status: data.status,
        },
        actor: { userId: data.userId },
      }),
    );
  });
}
