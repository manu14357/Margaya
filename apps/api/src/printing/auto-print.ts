import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm";
import db from "../database";
import {
  inventoryLedgerTable,
  type LabelKind,
  lotTable,
  type PrintTrigger,
  printerTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { subscribeToEvent } from "../events";
import type { HandlingUnitEventData } from "../handling-unit/types";
import {
  DOCUMENT_POSTED_EVENT,
  type StockDocumentEvent,
} from "../inventory-document/types";
import type { WorkOrderEvent } from "../production/types";
import { loadLabelData } from "./label-data";
import { renderLabelZpl } from "./label-render";
import {
  labelDesignFor,
  loadAllowedHosts,
  pickPrinter,
  queueAutoPrint,
} from "./service";

// Printing by itself. A printer whose "print on" lists a trigger prints its
// labels when that happens: a posted receipt's batch and serial labels, a
// released work order's traveler label, a posted shipment's shipping label,
// a new handling unit's label. Of the printers that print on it, the one
// at the place is chosen as for any print (work center, site, workspace),
// so one trigger makes one job per label kind. Each job carries a key of
// trigger, record and printer that the database keeps unique: an event
// heard twice, or by two instances, never prints twice. A failed job is
// in the queue for a retry like any other.

export type AutoPrint = {
  workspaceId: string;
  userId: string | null;
  trigger: PrintTrigger;
  kind: LabelKind;
  recordIds: readonly string[];
  place: { siteId?: string | null; workCenterId?: string | null };
  /** What makes this happening unique: a document, an order's release. */
  occurrence: string;
};

/** The printer that prints this by itself, or null. */
export async function autoPrinter(
  input: Pick<AutoPrint, "workspaceId" | "trigger" | "kind" | "place">,
) {
  const printers = await db
    .select()
    .from(printerTable)
    .where(
      and(
        eq(printerTable.workspaceId, input.workspaceId),
        eq(printerTable.active, true),
        sql`${input.trigger} = any(${printerTable.printOn})`,
      ),
    )
    .orderBy(asc(sql`lower(${printerTable.name})`), asc(printerTable.id));
  if (printers.length === 0) return null;
  return pickPrinter(
    printers,
    input.kind,
    input.place,
    await loadAllowedHosts(input.workspaceId),
  );
}

/** Prints the labels as one job, once; null when nothing printed it. */
export async function autoPrint(input: AutoPrint) {
  if (input.recordIds.length === 0) return null;
  const printer = await autoPrinter(input);
  if (!printer) return null;
  const records = [];
  for (const recordId of input.recordIds) {
    const data = await loadLabelData(input.kind, input.workspaceId, recordId);
    if (data) records.push({ recordId, ...data });
  }
  const [first] = records;
  if (!first) return null;
  const { design, templateId } = await labelDesignFor(
    input.workspaceId,
    input.kind,
  );
  const parts = [];
  for (const record of records) {
    parts.push(
      await renderLabelZpl(design, record.fields, { dpi: printer.dpi }),
    );
  }
  return queueAutoPrint({
    workspaceId: input.workspaceId,
    userId: input.userId,
    printer,
    labelTemplateId: templateId,
    labelKind: input.kind,
    recordId: first.recordId,
    recordLabel:
      records.length > 1
        ? `${first.label} +${records.length - 1}`
        : first.label,
    copies: 1,
    payload: parts.join(""),
    autoKey: `${input.trigger}:${input.occurrence}:${input.kind}:${printer.id}`,
  });
}

/** The batches and serial numbers a posted document took in, by label kind. */
export async function receivedLots(workspaceId: string, documentId: string) {
  const rows = await db
    .selectDistinct({ lotId: lotTable.id, kind: lotTable.kind })
    .from(inventoryLedgerTable)
    .innerJoin(lotTable, eq(lotTable.id, inventoryLedgerTable.lotId))
    .where(
      and(
        eq(inventoryLedgerTable.workspaceId, workspaceId),
        eq(inventoryLedgerTable.documentId, documentId),
        isNotNull(inventoryLedgerTable.lotId),
        gt(inventoryLedgerTable.quantity, "0"),
      ),
    )
    .orderBy(asc(lotTable.id));
  return {
    lot: rows.filter((row) => row.kind !== "serial").map((row) => row.lotId),
    serial: rows.filter((row) => row.kind === "serial").map((row) => row.lotId),
  };
}

/** Where a released order is made first: its site and first work center. */
async function orderPlace(workspaceId: string, orderId: string) {
  const [order] = await db
    .select({
      siteId: workOrderTable.siteId,
      releasedAt: workOrderTable.releasedAt,
    })
    .from(workOrderTable)
    .where(
      and(
        eq(workOrderTable.id, orderId),
        eq(workOrderTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  if (!order) return null;
  const [first] = await db
    .select({ workCenterId: workOrderOperationTable.workCenterId })
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, orderId))
    .orderBy(asc(workOrderOperationTable.position))
    .limit(1);
  return {
    siteId: order.siteId,
    workCenterId: first?.workCenterId ?? null,
    releasedAt: order.releasedAt,
  };
}

void subscribeToEvent<StockDocumentEvent>(
  DOCUMENT_POSTED_EVENT,
  async (data) => {
    if (!data?.workspaceId) return;
    const base = {
      workspaceId: data.workspaceId,
      userId: data.userId,
      place: { siteId: data.siteId },
      occurrence: data.documentId,
    };
    if (data.kind === "receipt") {
      const lots = await receivedLots(data.workspaceId, data.documentId);
      for (const kind of ["lot", "serial"] as const) {
        await autoPrint({
          ...base,
          trigger: "receipt_posted",
          kind,
          recordIds: lots[kind],
        });
      }
    } else if (data.kind === "shipment") {
      await autoPrint({
        ...base,
        trigger: "shipment_posted",
        kind: "shipping",
        recordIds: [data.documentId],
      });
    }
  },
);

void subscribeToEvent<WorkOrderEvent>("work_order.released", async (data) => {
  const orderId = data?.workOrder?.id;
  if (!data?.workspaceId || !orderId) return;
  const place = await orderPlace(data.workspaceId, orderId);
  if (!place) return;
  await autoPrint({
    workspaceId: data.workspaceId,
    userId: data.userId,
    trigger: "work_order_released",
    kind: "work_order",
    recordIds: [orderId],
    place,
    // Released again after going back to draft: a new traveler.
    occurrence: `${orderId}@${place.releasedAt?.getTime() ?? 0}`,
  });
});

void subscribeToEvent<HandlingUnitEventData>(
  "handling_unit.created",
  async (data) => {
    if (!data?.workspaceId || !data.unitId) return;
    await autoPrint({
      workspaceId: data.workspaceId,
      userId: data.userId,
      trigger: "handling_unit_created",
      kind: "handling_unit",
      recordIds: [data.unitId],
      place: { siteId: data.siteId },
      occurrence: data.unitId,
    });
  },
);
