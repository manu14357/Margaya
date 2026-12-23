import { compareDecimal } from "@margaya/apps";
import { eq } from "drizzle-orm";
import type { AuditAction } from "../audit-log/actions";
import { type AuditInput, recordAudit, trackAudit } from "../audit-log/record";
import db from "../database";
import { workOrderOperationTable, workOrderTable } from "../database/schema";
import { subscribeToEvent } from "../events";
import { productionPlanFor } from "../inspection-plan/service";
import {
  INSPECTION_EVENTS,
  INSPECTION_LOT_RECORD_TYPE,
  INSPECTION_PLAN_RECORD_TYPE,
  type InspectionLotEvent,
  type InspectionPlanEvent,
} from "../inspection-plan/types";
import { WORK_ORDER_EVENTS, type WorkOrderEvent } from "../production/types";
import { hadOperationLot } from "../production-floor/checks";
import { isQualityAppOn } from "../quality/platform";
import { hintRecordReaders } from "../ws/record-hints";
import { holdFinalOutput } from "./final-hold";
import { lotProjectId } from "./project";
import { cancelLotsOf, inTransaction, openLot } from "./service";

// Side effects of inspection plans and lots: the hint that refreshes open
// Quality screens (ids only, to members who may read plans and see the lot's
// project, if it has one), audit entries for decisions, and the lots
// production opens: one when an operation with a plan starts or has its first
// pieces reported, one when an order whose item has a final plan completes.

const READERS = [{ inspection_plan: ["read"] }] as const;

void subscribeToEvent<InspectionPlanEvent>(
  INSPECTION_EVENTS.planChanged,
  async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "QUALITY_CHANGED",
        recordType: INSPECTION_PLAN_RECORD_TYPE,
        recordId: data.planId,
      },
      READERS,
    );
    if (
      data.change !== "activated" &&
      data.change !== "archived" &&
      data.change !== "deleted"
    ) {
      return;
    }
    await trackAudit(async () =>
      recordAudit({
        workspaceId: data.workspaceId,
        action: "quality.inspection_plan_changed",
        target: {
          type: INSPECTION_PLAN_RECORD_TYPE,
          id: data.planId,
          label: data.number,
        },
        metadata: { change: data.change, revision: data.revision },
        actor: { userId: data.userId },
      }),
    );
  },
);

const LOT_AUDIT: Partial<Record<string, AuditAction>> = {
  [INSPECTION_EVENTS.lotDecided]: "quality.inspection_lot_decided",
  [INSPECTION_EVENTS.lotReviewed]: "quality.inspection_lot_reviewed",
  [INSPECTION_EVENTS.lotCancelled]: "quality.inspection_lot_cancelled",
};

for (const eventName of [
  INSPECTION_EVENTS.lotOpened,
  INSPECTION_EVENTS.lotChanged,
  INSPECTION_EVENTS.lotDecided,
  INSPECTION_EVENTS.lotReviewed,
  INSPECTION_EVENTS.lotCancelled,
]) {
  void subscribeToEvent<InspectionLotEvent>(eventName, async (data) => {
    if (!data?.workspaceId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "QUALITY_CHANGED",
        recordType: INSPECTION_LOT_RECORD_TYPE,
        recordId: data.lotId,
        projectId: await lotProjectId(data.lotId),
      },
      READERS,
    );
    const action = LOT_AUDIT[eventName];
    if (!action) return;
    const entry: AuditInput = {
      workspaceId: data.workspaceId,
      action,
      target: {
        type: INSPECTION_LOT_RECORD_TYPE,
        id: data.lotId,
        label: data.number,
      },
      metadata: {
        source: data.source,
        status: data.status,
        result: data.result ?? null,
        review: data.review ?? null,
      },
      actor: { userId: data.userId },
    };
    await trackAudit(async () => recordAudit(entry));
  });
}

// --- Production opens lots -------------------------------------------------

async function openProductionLot(
  event: WorkOrderEvent,
  stage: "operation" | "final",
) {
  if (!(await isQualityAppOn(event.workspaceId))) return;
  const [order] = await db
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      itemId: workOrderTable.itemId,
      quantity: workOrderTable.quantity,
      completedQuantity: workOrderTable.completedQuantity,
    })
    .from(workOrderTable)
    .where(eq(workOrderTable.id, event.workOrder.id))
    .limit(1);
  if (!order) return;
  let operation: {
    id: string;
    methodOperationId: string | null;
    targetQuantity: string;
  } | null = null;
  if (stage === "operation") {
    if (!event.operation) return;
    const [row] = await db
      .select({
        id: workOrderOperationTable.id,
        methodOperationId: workOrderOperationTable.methodOperationId,
        targetQuantity: workOrderOperationTable.targetQuantity,
      })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.id, event.operation.id))
      .limit(1);
    if (!row?.methodOperationId) return;
    operation = row;
  }
  const plan = await productionPlanFor(db, event.workspaceId, {
    itemId: order.itemId,
    methodOperationId: operation?.methodOperationId ?? null,
  });
  if (!plan) return;
  const lotSize =
    stage === "operation"
      ? (operation?.targetQuantity ?? order.quantity)
      : compareDecimal(order.completedQuantity, "0") > 0
        ? order.completedQuantity
        : order.quantity;
  if (compareDecimal(lotSize, "0") <= 0) return;
  await inTransaction(async (context) => {
    const lot = await openLot(context, {
      workspaceId: event.workspaceId,
      userId: event.userId,
      plan,
      source: stage,
      itemId: order.itemId,
      supplierId: null,
      lotSize,
      reference: order.number,
      workOrderId: order.id,
      operationId: operation?.id ?? null,
    });
    await holdFinalOutput(context, lot, event.userId);
  });
}

void subscribeToEvent<WorkOrderEvent>(
  WORK_ORDER_EVENTS.operationStarted,
  async (event) => {
    if (event?.workspaceId) await openProductionLot(event, "operation");
  },
);

// Pieces can come before any timer: reported at the end of a shift, entered
// later, or received from a supplier.
void subscribeToEvent<WorkOrderEvent>(
  WORK_ORDER_EVENTS.operationReported,
  async (event) => {
    if (!event?.workspaceId || !event.operation) return;
    if (await hadOperationLot(db, event.operation.id)) return;
    await openProductionLot(event, "operation");
  },
);

void subscribeToEvent<WorkOrderEvent>(
  WORK_ORDER_EVENTS.completed,
  async (event) => {
    if (event?.workspaceId) await openProductionLot(event, "final");
  },
);

void subscribeToEvent<WorkOrderEvent>(
  WORK_ORDER_EVENTS.cancelled,
  async (event) => {
    if (!event?.workspaceId) return;
    await inTransaction((context) =>
      cancelLotsOf(
        context,
        { workOrderId: event.workOrder.id },
        event.userId,
        `${event.workOrder.number} was cancelled`,
      ),
    );
  },
);
