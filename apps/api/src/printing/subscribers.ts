import type { AuditAction } from "../audit-log/actions";
import { recordAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { memberIdsWith } from "../utils/member-ids-with";
import { broadcastToUser } from "../ws";
import { hintRecordReaders } from "../ws/record-hints";
import { ITEM_GTINS_EVENT } from "./gtins";
import {
  PRINT_JOB_CHANGED_EVENT,
  PRINTING_CHANGED_EVENT,
  type PrintingChangedEvent,
  type PrintJobChangedEvent,
} from "./types";

// Printing on the user socket: PRINTING_CHANGED with the record type and id
// to members who may read printing (printers, label designs, PDF layouts
// and the allow-list). A print job is told only to its maker and to those
// who may manage printing, like the queue itself. Settings changes are
// audited.

const READERS = { printing: ["read"] };
const MANAGERS = { printing: ["manage"] };

function auditAction(event: PrintingChangedEvent): AuditAction {
  switch (event.recordType) {
    case "printer":
      return event.action === "created"
        ? "printing.printer_created"
        : event.action === "deleted"
          ? "printing.printer_deleted"
          : "printing.printer_updated";
    case "label_template":
      return "printing.label_template_changed";
    case "pdf_template":
      return "printing.pdf_template_changed";
    case "printing_settings":
      return "printing.settings_changed";
  }
}

void subscribeToEvent<PrintingChangedEvent>(
  PRINTING_CHANGED_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PRINTING_CHANGED",
        recordType: data.recordType,
        recordId: data.recordId,
      },
      READERS,
    );
    await recordAudit({
      workspaceId: data.workspaceId,
      action: auditAction(data),
      target: {
        type: data.recordType,
        id: data.recordId,
        label: data.name ?? null,
      },
      metadata: { action: data.action },
      actor: data.userId ? { userId: data.userId } : null,
    });
  },
);

void subscribeToEvent<PrintJobChangedEvent>(
  PRINT_JOB_CHANGED_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    const hint = {
      workspaceId: data.workspaceId,
      type: "PRINTING_CHANGED",
      recordType: "print_job",
      recordId: data.jobId,
    };
    await hintRecordReaders(hint, MANAGERS);
    if (!data.userId) return;
    const [readers, managers] = await Promise.all([
      memberIdsWith(data.workspaceId, READERS),
      memberIdsWith(data.workspaceId, MANAGERS),
    ]);
    if (readers.includes(data.userId) && !managers.includes(data.userId)) {
      broadcastToUser(data.userId, hint);
    }
  },
);

// An item's GTINs: to those who may read items, under the printing hint
// (the GTIN field lives with labels and barcodes).
void subscribeToEvent<{ workspaceId: string; itemId: string }>(
  ITEM_GTINS_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "PRINTING_CHANGED",
        recordType: "item_gtin",
        recordId: data.itemId,
      },
      { item: ["read"] },
    );
  },
);
