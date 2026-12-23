import { eq } from "drizzle-orm";
import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import { supplierTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { hintRecordReaders } from "../ws/record-hints";
import {
  SUPPLIER_PORTAL_ACCOUNT_RECORD_TYPE,
  SUPPLIER_PORTAL_EVENTS,
  SUPPLIER_PORTAL_SETTINGS_EVENT,
  type SupplierPortalEvent,
  type SupplierPortalSettingsEvent,
} from "./types";

// Supplier portal events: a PURCHASING_CHANGED hint (the record type and
// id only) to members who read suppliers, and an audit line for what an
// admin would want to trace. A sign-in only refreshes open screens; its IP
// and address stay out of every event.

const AUDITED = new Set<string>([
  "supplier_portal.invited",
  "supplier_portal.activated",
  "supplier_portal.disabled",
  "supplier_portal.enabled",
  "supplier_portal.signed_out",
]);

async function supplierNumber(supplierId: string) {
  const [row] = await db
    .select({ number: supplierTable.number })
    .from(supplierTable)
    .where(eq(supplierTable.id, supplierId))
    .limit(1);
  return row?.number ?? null;
}

for (const name of SUPPLIER_PORTAL_EVENTS) {
  void subscribeToEvent<SupplierPortalEvent>(name, async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PURCHASING_CHANGED",
        recordType: SUPPLIER_PORTAL_ACCOUNT_RECORD_TYPE,
        ...(data.accountId ? { recordId: data.accountId } : {}),
      },
      [{ supplier: ["read"] }],
    );
    if (!AUDITED.has(name) || !data.accountId) return;
    const label = await supplierNumber(data.supplierId);
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: name as AuditAction,
        target: {
          type: SUPPLIER_PORTAL_ACCOUNT_RECORD_TYPE,
          id: data.accountId,
          label,
        },
        metadata: { supplierId: data.supplierId },
        actor: { userId: data.userId },
      }),
    );
  });
}

void subscribeToEvent<SupplierPortalSettingsEvent>(
  SUPPLIER_PORTAL_SETTINGS_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PURCHASING_CHANGED",
        recordType: "supplier_portal",
      },
      [{ supplier: ["read"] }],
    );
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: SUPPLIER_PORTAL_SETTINGS_EVENT,
        target: { type: "workspace", id: data.workspaceId, label: null },
        metadata: { changed: data.changed },
        actor: { userId: data.userId },
      }),
    );
  },
);
