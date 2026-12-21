import type { AuditAction } from "../../audit-log/actions";
import { recordAudit, trackAudit } from "../../audit-log/record";
import { subscribeToEvent } from "../../events";
import { hintRecordReaders } from "../../ws/record-hints";
import {
  SUPPLIER_BILL_EVENTS,
  SUPPLIER_BILL_RECORD_TYPE,
  type SupplierBillEventData,
} from "./types";

// Bill events become a live hint for the people who may read bills, and the
// audit log keeps approvals (overrides apart), paid dates and voids. Hints
// and audit entries carry ids, the number and statuses, never an amount.

const READERS = { supplier_bill: ["read"] };

for (const eventName of SUPPLIER_BILL_EVENTS) {
  void subscribeToEvent<SupplierBillEventData>(eventName, async (data) => {
    if (!data?.workspaceId || !data.billId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "SUPPLIER_BILLS_UPDATED",
        recordType: SUPPLIER_BILL_RECORD_TYPE,
        recordId: data.billId,
      },
      READERS,
    );
  });
}

function auditActionOf(
  eventName: string,
  data: SupplierBillEventData,
): AuditAction | null {
  if (eventName === "supplier_bill.approved") {
    return data.overridden
      ? "supplier_bill.override_approved"
      : "supplier_bill.approved";
  }
  if (eventName === "supplier_bill.paid") return "supplier_bill.paid";
  if (eventName === "supplier_bill.voided") return "supplier_bill.voided";
  return null;
}

for (const eventName of [
  "supplier_bill.approved",
  "supplier_bill.paid",
  "supplier_bill.voided",
] as const) {
  void subscribeToEvent<SupplierBillEventData>(eventName, async (data) => {
    const action = data?.workspaceId ? auditActionOf(eventName, data) : null;
    if (!action) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: {
          type: SUPPLIER_BILL_RECORD_TYPE,
          id: data.billId,
          label: data.number,
        },
        metadata: {
          supplierId: data.supplierId,
          from: data.from ?? null,
          to: data.status,
          matchResult: data.matchResult ?? null,
          ...(data.paid !== undefined ? { paid: data.paid } : {}),
        },
        actor: { userId: data.userId },
      }),
    );
  });
}
