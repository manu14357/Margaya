import { addDecimal, compareDecimal } from "@margaya/apps";
import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  gaugeTable,
  type INSPECTION_LOT_SOURCES,
  type INSPECTION_LOT_STATUSES,
  inspectionLotTable,
  inspectionMeasurementTable,
  inspectionPlanTable,
  inventoryDocumentTable,
  itemTable,
  registerItemTable,
  supplierTable,
  userTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import type { TaskCreateProbe } from "../inspection/follow-up";
import { samplePlan, switchingSeverity } from "../inspection-plan/sampling";
import {
  type CharacteristicRow,
  characteristicsOf,
  characteristicView,
  type PlanRow,
  samplingRuleOf,
} from "../inspection-plan/service";
import {
  INSPECTION_EVENTS,
  INSPECTION_LOT_RECORD_TYPE,
  type InspectionLotEvent,
} from "../inspection-plan/types";
import { type Executor, loadStockItems } from "../inventory/catalog";
import { takeNextNumber } from "../numbering/service";
import {
  PRODUCTION_CHANGED_EVENT,
  WORK_ORDER_RECORD_TYPE,
} from "../production/types";
import { checkGaugeUse } from "../quality/gauge-use";
import { createIssue } from "../quality/issues";
import { qualitySettings } from "../quality/settings";
import { recordEvent } from "../record-event";
import type { SigningStep } from "../signature/service";
import { assertQuantityFitsItem } from "../unit/service";
import type { PostingContext } from "../utils/posting";
import { releaseFinalOutput, settleFinalOutput } from "./final-hold";
import { lotInView, lotProjectId } from "./project";
import {
  type CharacteristicRule,
  characteristicSamples,
  lotVerdict,
  mayReview,
  readingResult,
} from "./verdict";

// Inspection lots: one per receipt line, work order operation, finished
// work order or manual check, with the sample frozen when it opens. Readings
// fill a samples × characteristics grid; the verdict comes from them, a
// person decides, and a second person approves where the plan asks it.
// Every path (web, API keys, MCP, floor devices) goes through here.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;

export type LotRow = typeof inspectionLotTable.$inferSelect;
export type MeasurementRow = typeof inspectionMeasurementTable.$inferSelect;
export type LotSource = (typeof INSPECTION_LOT_SOURCES)[number];
export type LotStatus = (typeof INSPECTION_LOT_STATUSES)[number];

export const LOT_NOT_FOUND = "Inspection lot not found";
export const OPEN_STATUSES = ["pending", "in_progress", "in_review"] as const;
/** How many decided lots the switching rules look back on. */
const HISTORY_DEPTH = 50;
const MAX_READINGS = 2000;

const conflict = (message: string) => new HTTPException(409, { message });
const bad = (message: string) => new HTTPException(400, { message });

/** Runs `run` in one transaction, then its after-commit steps. */
export async function inTransaction<T>(
  run: (context: PostingContext) => Promise<T>,
): Promise<T> {
  const steps: Array<() => unknown> = [];
  const result = await db.transaction((tx) =>
    run({ tx, afterCommit: (step) => steps.push(step) }),
  );
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      console.error("Inspection lot: a step after commit failed", error);
    }
  }
  return result;
}

function eventOf(
  lot: LotRow,
  userId: string | null,
  extra: Partial<InspectionLotEvent> = {},
): InspectionLotEvent {
  return {
    workspaceId: lot.workspaceId,
    userId,
    lotId: lot.id,
    number: lot.number,
    planId: lot.planId,
    status: lot.status,
    source: lot.source,
    itemId: lot.itemId,
    supplierId: lot.supplierId,
    workOrderId: lot.workOrderId,
    operationId: lot.operationId,
    documentId: lot.documentId,
    ...extra,
  };
}

/** After the commit: tells subscribers, and the floor screen for orders. */
export function announce(
  context: Pick<PostingContext, "afterCommit">,
  name: (typeof INSPECTION_EVENTS)[keyof typeof INSPECTION_EVENTS],
  lot: LotRow,
  userId: string | null,
  extra: Partial<InspectionLotEvent> = {},
) {
  context.afterCommit(async () => {
    await publishEvent(name, eventOf(lot, userId, extra));
    if (lot.workOrderId) await productionHint(lot);
  });
}

async function productionHint(lot: LotRow) {
  if (!lot.workOrderId) return;
  await publishEvent(PRODUCTION_CHANGED_EVENT, {
    workspaceId: lot.workspaceId,
    recordType: WORK_ORDER_RECORD_TYPE,
    recordId: lot.workOrderId,
    projectId: await lotProjectId(lot.id),
    operationId: lot.operationId,
  });
}

function history(
  tx: Transaction,
  lot: Pick<LotRow, "workspaceId" | "id">,
  action: string,
  actorId: string | null,
  changes: Record<string, unknown> | null = null,
) {
  return recordEvent(tx, {
    workspaceId: lot.workspaceId,
    recordType: INSPECTION_LOT_RECORD_TYPE,
    recordId: lot.id,
    action,
    actorId,
    changes,
  });
}

export function ruleOf(row: CharacteristicRow): CharacteristicRule {
  return {
    id: row.id,
    kind: row.kind,
    lowerLimit: row.lowerLimit,
    upperLimit: row.upperLimit,
    acceptedChoices: row.acceptedChoices,
    frequency: row.frequency,
    frequencyN: row.frequencyN,
    critical: row.critical,
  };
}

const sameSupplier = (supplierId: string | null) =>
  supplierId
    ? eq(inspectionLotTable.supplierId, supplierId)
    : isNull(inspectionLotTable.supplierId);

// --- Opening -----------------------------------------------------------------

export type OpenLotInput = {
  workspaceId: string;
  userId: string | null;
  plan: PlanRow;
  source: LotSource;
  itemId: string | null;
  supplierId: string | null;
  lotSize: string;
  reference?: string | null;
  receiptLineId?: string | null;
  documentId?: string | null;
  workOrderId?: string | null;
  operationId?: string | null;
};

/**
 * Opens a lot inside the caller's transaction. The sample comes from the lot
 * size and the plan, at the severity the family's decided lots from this
 * supplier have reached; it is frozen on the lot. A lot whose source has one
 * already returns that one. When no characteristic is due on this lot
 * (every-Nth checks only), it opens accepted, with nobody as decider.
 */
export async function openLot(
  context: PostingContext,
  input: OpenLotInput,
): Promise<LotRow> {
  const { tx } = context;
  const existing = await lotOfSource(tx, input);
  if (existing) return existing;
  const lotSize = Number(input.lotSize);
  if (!(lotSize > 0)) throw bad("lotSize: above zero");
  const characteristics = await characteristicsOf([input.plan.id], tx);
  if (characteristics.length === 0) {
    throw conflict("The plan has no characteristics");
  }
  const family = and(
    eq(inspectionLotTable.workspaceId, input.workspaceId),
    eq(inspectionLotTable.familyId, input.plan.familyId),
    sameSupplier(input.supplierId),
  );
  const [decided, [{ total } = { total: 0 }], settings] = await Promise.all([
    tx
      .select({ status: inspectionLotTable.status })
      .from(inspectionLotTable)
      .where(
        and(
          family,
          inArray(inspectionLotTable.status, ["accepted", "rejected"]),
          isNotNull(inspectionLotTable.decidedBy),
        ),
      )
      .orderBy(desc(inspectionLotTable.decidedAt))
      .limit(HISTORY_DEPTH),
    tx
      .select({ total: count() })
      .from(inspectionLotTable)
      .where(and(family, sql`${inspectionLotTable.status} <> 'cancelled'`)),
    qualitySettings(input.workspaceId, tx),
  ]);
  const severity = switchingSeverity(
    decided
      .reverse()
      .map((row) => (row.status === "rejected" ? "rejected" : "accepted")),
    settings.allowReducedInspection,
  );
  const sampling = samplePlan(samplingRuleOf(input.plan), lotSize, severity);
  // Keyed by the characteristic's key, which a backup restore keeps.
  const samples = characteristicSamples(
    characteristics.map((row) => ({ ...ruleOf(row), id: row.key })),
    sampling.sampleSize,
    total + 1,
  );
  const skipped = Object.keys(samples).length === 0;
  const now = new Date();
  const number = await takeNextNumber(tx, {
    workspaceId: input.workspaceId,
    sequenceKey: INSPECTION_LOT_RECORD_TYPE,
  });
  const [lot] = await tx
    .insert(inspectionLotTable)
    .values({
      workspaceId: input.workspaceId,
      number,
      planId: input.plan.id,
      familyId: input.plan.familyId,
      itemId: input.itemId,
      supplierId: input.supplierId,
      source: input.source,
      receiptLineId: input.receiptLineId ?? null,
      documentId: input.documentId ?? null,
      workOrderId: input.workOrderId ?? null,
      operationId: input.operationId ?? null,
      reference: input.reference?.trim().slice(0, 200) || null,
      lotSize: input.lotSize,
      sampleSize: sampling.sampleSize,
      severity: sampling.severity ?? "normal",
      codeLetter: sampling.codeLetter,
      acceptNumber: sampling.accept,
      rejectNumber: sampling.reject,
      characteristicSamples: samples,
      status: skipped ? "accepted" : "pending",
      reviewRequired: input.plan.reviewRequired,
      decidedAt: skipped ? now : null,
      createdBy: input.userId,
    })
    .onConflictDoNothing()
    .returning();
  if (!lot) {
    // Another posting opened it first.
    const raced = await lotOfSource(tx, input);
    if (raced) return raced;
    throw conflict("The inspection lot could not be opened");
  }
  await history(tx, lot, "created", input.userId, {
    plan: input.plan.number,
    source: input.source,
    sampleSize: lot.sampleSize,
    severity: lot.severity,
    ...(skipped ? { skipped: true } : {}),
  });
  announce(context, INSPECTION_EVENTS.lotOpened, lot, input.userId);
  return lot;
}

async function lotOfSource(
  reader: Reader,
  input: Pick<
    OpenLotInput,
    "source" | "receiptLineId" | "operationId" | "workOrderId"
  >,
): Promise<LotRow | null> {
  const where =
    input.source === "receipt" && input.receiptLineId
      ? eq(inspectionLotTable.receiptLineId, input.receiptLineId)
      : input.source === "operation" && input.operationId
        ? and(
            eq(inspectionLotTable.source, "operation"),
            eq(inspectionLotTable.operationId, input.operationId),
          )
        : input.source === "final" && input.workOrderId
          ? and(
              eq(inspectionLotTable.source, "final"),
              eq(inspectionLotTable.workOrderId, input.workOrderId),
            )
          : null;
  if (!where) return null;
  const [lot] = await reader
    .select()
    .from(inspectionLotTable)
    .where(and(where, sql`${inspectionLotTable.status} <> 'cancelled'`))
    .limit(1);
  return lot ?? null;
}

/** Quantities in the item's unit: a piece can't be half inspected. */
async function assertPieces(
  executor: Executor,
  workspaceId: string,
  itemId: string | null,
  quantities: readonly string[],
) {
  if (!itemId) return;
  const items = await loadStockItems(executor, workspaceId, [itemId]);
  const item = items.get(itemId);
  if (!item) return;
  for (const quantity of quantities) assertQuantityFitsItem(quantity, item);
}

/** A lot someone opens by hand on an active plan. */
export async function openManualLot(input: {
  workspaceId: string;
  userId: string;
  planId: string;
  lotSize: string;
  reference?: string | null;
}): Promise<LotRow> {
  return inTransaction(async (context) => {
    const [plan] = await context.tx
      .select()
      .from(inspectionPlanTable)
      .where(
        and(
          eq(inspectionPlanTable.id, input.planId),
          eq(inspectionPlanTable.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);
    if (!plan)
      throw new HTTPException(404, { message: "Inspection plan not found" });
    if (plan.status !== "active") {
      throw conflict("Only an active plan opens lots");
    }
    await assertPieces(context.tx, input.workspaceId, plan.itemId, [
      input.lotSize,
    ]);
    return openLot(context, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      plan,
      source: "manual",
      itemId: plan.itemId,
      supplierId: plan.supplierId,
      lotSize: input.lotSize,
      reference: input.reference,
    });
  });
}

// --- Reading -----------------------------------------------------------------

export async function findLot(
  lotId: string,
  reader: Reader = db,
): Promise<LotRow | null> {
  const [lot] = await reader
    .select()
    .from(inspectionLotTable)
    .where(eq(inspectionLotTable.id, lotId))
    .limit(1);
  return lot ?? null;
}

async function lockLot(tx: Transaction, lotId: string): Promise<LotRow> {
  const [lot] = await tx
    .select()
    .from(inspectionLotTable)
    .where(eq(inspectionLotTable.id, lotId))
    .for("update")
    .limit(1);
  if (!lot) throw new HTTPException(404, { message: LOT_NOT_FOUND });
  return lot;
}

export type LotListQuery = {
  status?: "open" | "decided" | "all" | LotStatus;
  source?: LotSource;
  planId?: string;
  itemId?: string;
  supplierId?: string;
  workOrderId?: string;
  operationId?: string;
  q?: string;
};

/**
 * Lots of a workspace, newest first. Lots of work orders in projects the
 * caller can't see are left out.
 */
export async function listLots(
  workspaceId: string,
  query: LotListQuery,
  hiddenProjectIds: readonly string[],
) {
  const conditions: (SQL | undefined)[] = [
    eq(inspectionLotTable.workspaceId, workspaceId),
  ];
  const status = query.status ?? "open";
  if (status === "open") {
    conditions.push(inArray(inspectionLotTable.status, [...OPEN_STATUSES]));
  } else if (status === "decided") {
    conditions.push(
      inArray(inspectionLotTable.status, ["accepted", "rejected"]),
    );
  } else if (status !== "all") {
    conditions.push(eq(inspectionLotTable.status, status));
  }
  if (query.source)
    conditions.push(eq(inspectionLotTable.source, query.source));
  if (query.planId) {
    conditions.push(eq(inspectionLotTable.planId, query.planId));
  }
  if (query.itemId)
    conditions.push(eq(inspectionLotTable.itemId, query.itemId));
  if (query.supplierId) {
    conditions.push(eq(inspectionLotTable.supplierId, query.supplierId));
  }
  if (query.workOrderId) {
    conditions.push(eq(inspectionLotTable.workOrderId, query.workOrderId));
  }
  if (query.operationId) {
    conditions.push(eq(inspectionLotTable.operationId, query.operationId));
  }
  if (query.q?.trim()) {
    const pattern = `%${query.q.trim().replace(/[%_\\]/g, "\\$&")}%`;
    conditions.push(
      or(
        ilike(inspectionLotTable.number, pattern),
        ilike(inspectionLotTable.reference, pattern),
      ),
    );
  }
  conditions.push(lotInView(hiddenProjectIds));
  const rows = await db
    .select({ lot: inspectionLotTable })
    .from(inspectionLotTable)
    .where(and(...conditions))
    .orderBy(
      desc(inspectionLotTable.createdAt),
      desc(inspectionLotTable.number),
    )
    .limit(500);
  const lots = rows.map((row) => row.lot);
  const labels = await lotLabels(workspaceId, lots);
  return { lots: lots.map((lot) => lotSummary(lot, labels)) };
}

/** Labels of what lots point at, for lists and pages. */
async function lotLabels(workspaceId: string, lots: readonly LotRow[]) {
  const ids = <K extends keyof LotRow>(key: K) => [
    ...new Set(lots.flatMap((lot) => (lot[key] as string | null) ?? [])),
  ];
  const planIds = ids("planId");
  const itemIds = ids("itemId");
  const supplierIds = ids("supplierId");
  const documentIds = ids("documentId");
  const workOrderIds = ids("workOrderId");
  const operationIds = ids("operationId");
  const [plans, items, suppliers, documents, orders, operations] =
    await Promise.all([
      planIds.length
        ? db
            .select({
              id: inspectionPlanTable.id,
              number: inspectionPlanTable.number,
              name: inspectionPlanTable.name,
              revision: inspectionPlanTable.revision,
              usage: inspectionPlanTable.usage,
            })
            .from(inspectionPlanTable)
            .where(inArray(inspectionPlanTable.id, planIds))
        : [],
      itemIds.length
        ? db
            .select({
              id: itemTable.id,
              number: itemTable.number,
              name: itemTable.name,
              revision: itemTable.revision,
            })
            .from(itemTable)
            .where(
              and(
                eq(itemTable.workspaceId, workspaceId),
                inArray(itemTable.id, itemIds),
              ),
            )
        : [],
      supplierIds.length
        ? db
            .select({
              id: supplierTable.id,
              number: supplierTable.number,
              name: supplierTable.name,
            })
            .from(supplierTable)
            .where(
              and(
                eq(supplierTable.workspaceId, workspaceId),
                inArray(supplierTable.id, supplierIds),
              ),
            )
        : [],
      documentIds.length
        ? db
            .select({
              id: inventoryDocumentTable.id,
              number: inventoryDocumentTable.number,
            })
            .from(inventoryDocumentTable)
            .where(inArray(inventoryDocumentTable.id, documentIds))
        : [],
      workOrderIds.length
        ? db
            .select({
              id: workOrderTable.id,
              number: workOrderTable.number,
              status: workOrderTable.status,
            })
            .from(workOrderTable)
            .where(inArray(workOrderTable.id, workOrderIds))
        : [],
      operationIds.length
        ? db
            .select({
              id: workOrderOperationTable.id,
              name: workOrderOperationTable.name,
              position: workOrderOperationTable.position,
            })
            .from(workOrderOperationTable)
            .where(inArray(workOrderOperationTable.id, operationIds))
        : [],
    ]);
  const byId = <T extends { id: string }>(rows: readonly T[]) =>
    new Map(rows.map((row) => [row.id, row]));
  return {
    plans: byId(plans),
    items: byId(items),
    suppliers: byId(suppliers),
    documents: byId(documents),
    orders: byId(orders),
    operations: byId(operations),
  };
}

type LotLabels = Awaited<ReturnType<typeof lotLabels>>;

export function lotSummary(lot: LotRow, labels: LotLabels) {
  return {
    id: lot.id,
    number: lot.number,
    status: lot.status,
    source: lot.source,
    plan: labels.plans.get(lot.planId) ?? null,
    item: lot.itemId ? (labels.items.get(lot.itemId) ?? null) : null,
    supplier: lot.supplierId
      ? (labels.suppliers.get(lot.supplierId) ?? null)
      : null,
    document: lot.documentId
      ? (labels.documents.get(lot.documentId) ?? null)
      : null,
    workOrder: lot.workOrderId
      ? (labels.orders.get(lot.workOrderId) ?? null)
      : null,
    operation: lot.operationId
      ? (labels.operations.get(lot.operationId) ?? null)
      : null,
    reference: lot.reference,
    lotSize: lot.lotSize,
    sampleSize: lot.sampleSize,
    severity: lot.severity,
    codeLetter: lot.codeLetter,
    acceptNumber: lot.acceptNumber,
    rejectNumber: lot.rejectNumber,
    reviewRequired: lot.reviewRequired,
    proposedResult: lot.proposedResult,
    acceptedQuantity: lot.acceptedQuantity,
    rejectedQuantity: rejectedPart(lot),
    decidedAt: lot.decidedAt,
    reviewedAt: lot.reviewedAt,
    qualityIssueId: lot.qualityIssueId,
    createdAt: lot.createdAt,
    updatedAt: lot.updatedAt,
  };
}

async function measurementsOf(lotId: string, reader: Reader = db) {
  return reader
    .select()
    .from(inspectionMeasurementTable)
    .where(eq(inspectionMeasurementTable.lotId, lotId))
    .orderBy(
      asc(inspectionMeasurementTable.characteristicId),
      asc(inspectionMeasurementTable.sampleIndex),
    );
}

/** Samples per characteristic id (the lot keeps them by key). */
function samplesById(
  lot: Pick<LotRow, "characteristicSamples">,
  characteristics: readonly Pick<CharacteristicRow, "id" | "key">[],
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of characteristics) {
    const samples = lot.characteristicSamples[row.key];
    if (samples) out[row.id] = samples;
  }
  return out;
}

/** What a lot's readings say now. */
export function verdictOf(
  lot: Pick<LotRow, "characteristicSamples" | "rejectNumber">,
  characteristics: readonly CharacteristicRow[],
  measurements: readonly Pick<
    MeasurementRow,
    "characteristicId" | "sampleIndex" | "result"
  >[],
) {
  return lotVerdict({
    rules: characteristics.map(ruleOf),
    samples: samplesById(lot, characteristics),
    results: measurements,
    rejectNumber: lot.rejectNumber,
  });
}

/**
 * A lot with its plan's characteristics (those it checks), the readings,
 * the verdict and who did what. `viewerId` says whether the viewer may
 * review it.
 */
export async function lotDetail(lot: LotRow, viewerId: string) {
  const [labels, characteristics, measurements, [guide]] = await Promise.all([
    lotLabels(lot.workspaceId, [lot]),
    characteristicsOf([lot.planId]),
    measurementsOf(lot.id),
    db
      .select({
        text: inspectionPlanTable.description,
        parameters: inspectionPlanTable.parameters,
      })
      .from(inspectionPlanTable)
      .where(eq(inspectionPlanTable.id, lot.planId))
      .limit(1),
  ]);
  const checked = characteristics.filter(
    (row) => (lot.characteristicSamples[row.key] ?? 0) > 0,
  );
  const gaugeIds = [
    ...new Set([
      ...checked.flatMap((row) => row.gaugeId ?? []),
      ...measurements.flatMap((row) => row.gaugeId ?? []),
    ]),
  ];
  const userIds = [
    ...new Set(
      [
        lot.decidedBy,
        lot.reviewedBy,
        lot.createdBy,
        ...measurements.map((row) => row.recordedBy),
      ].filter((id): id is string => Boolean(id)),
    ),
  ];
  const [gauges, users] = await Promise.all([
    gaugeIds.length
      ? db
          .select({
            id: registerItemTable.id,
            name: registerItemTable.name,
            number: gaugeTable.number,
          })
          .from(gaugeTable)
          .innerJoin(
            registerItemTable,
            eq(registerItemTable.id, gaugeTable.registerItemId),
          )
          .where(
            and(
              eq(gaugeTable.workspaceId, lot.workspaceId),
              inArray(gaugeTable.registerItemId, gaugeIds),
            ),
          )
      : [],
    userIds.length
      ? db
          .select({ id: userTable.id, name: userTable.name })
          .from(userTable)
          .where(inArray(userTable.id, userIds))
      : [],
  ]);
  const gaugeById = new Map(gauges.map((row) => [row.id, row]));
  const userById = new Map(users.map((row) => [row.id, row]));
  const person = (id: string | null) =>
    id ? (userById.get(id) ?? { id, name: "" }) : null;
  const verdict = verdictOf(lot, checked, measurements);
  const recorders = measurements.map((row) => row.recordedBy);
  return {
    ...lotSummary(lot, labels),
    decidedBy: person(lot.decidedBy),
    decisionNote: lot.decisionNote,
    reviewedBy: person(lot.reviewedBy),
    reviewNote: lot.reviewNote,
    createdBy: person(lot.createdBy),
    characteristics: checked.map((row) => ({
      ...characteristicView(row, gaugeById),
      samples: lot.characteristicSamples[row.key] ?? 0,
    })),
    measurements: measurements.map((row) => {
      const gauge = row.gaugeId ? gaugeById.get(row.gaugeId) : undefined;
      return {
        id: row.id,
        characteristicId: row.characteristicId,
        sampleIndex: row.sampleIndex,
        numberValue: row.numberValue,
        result: row.result,
        choiceValue: row.choiceValue,
        gauge: gauge
          ? { id: gauge.id, name: gauge.name, number: gauge.number }
          : null,
        gaugeStatus: row.gaugeStatus,
        note: row.note,
        recordedBy: person(row.recordedBy),
        recordedAt: row.recordedAt,
      };
    }),
    verdict,
    sampleLabels: lot.sampleLabels ?? {},
    planGuide: {
      text: guide?.text ?? null,
      parameters: guide?.parameters ?? [],
    },
    mayReview:
      lot.status === "in_review" && mayReview(viewerId, lot, recorders),
  };
}

// --- Sample labels -----------------------------------------------------------

/** The most samples any characteristic of the lot checks. */
function sampleCount(lot: Pick<LotRow, "characteristicSamples">): number {
  return Math.max(0, ...Object.values(lot.characteristicSamples ?? {}));
}

/**
 * Names the piece a sample is by its serial or label. A scan without a
 * sample number finds the sample already labelled with that code, or takes
 * the first sample without a label. A null label clears one. Only while
 * readings can still be recorded.
 */
export async function labelSample(input: {
  lot: LotRow;
  userId: string;
  label: string | null;
  sampleIndex?: number;
}): Promise<{ lot: LotRow; sampleIndex: number; added: boolean }> {
  const label = input.label?.trim() || null;
  return inTransaction(async (context) => {
    const { tx } = context;
    const lot = await lockLot(tx, input.lot.id);
    if (lot.status !== "pending" && lot.status !== "in_progress") {
      throw conflict(
        lot.status === "in_review"
          ? "The lot waits for review. Send it back to change samples."
          : "The lot is decided",
      );
    }
    const total = sampleCount(lot);
    const labels = { ...(lot.sampleLabels ?? {}) };
    const holder = label
      ? Object.entries(labels).find(([, value]) => value === label)?.[0]
      : undefined;
    let sampleIndex = input.sampleIndex;
    if (sampleIndex === undefined) {
      if (!label) throw bad("label: scan or type one");
      // Scanning a piece again goes to its sample.
      if (holder) return { lot, sampleIndex: Number(holder), added: false };
      sampleIndex = Array.from({ length: total }, (_, i) => i + 1).find(
        (index) => !labels[String(index)],
      );
      if (sampleIndex === undefined) {
        throw conflict(
          `Every sample of this lot has a label already (${total} samples)`,
        );
      }
    }
    if (sampleIndex < 1 || sampleIndex > total) {
      throw bad(`sampleIndex: 1 to ${total}`);
    }
    if (holder && Number(holder) !== sampleIndex) {
      throw conflict(`Sample ${holder} has this label already`);
    }
    if (label) labels[String(sampleIndex)] = label;
    else delete labels[String(sampleIndex)];
    const [next = lot] = await tx
      .update(inspectionLotTable)
      .set({ sampleLabels: labels, updatedAt: new Date() })
      .where(eq(inspectionLotTable.id, lot.id))
      .returning();
    await history(tx, lot, "sample_labelled", input.userId, {
      sampleIndex,
      label,
    });
    announce(context, INSPECTION_EVENTS.lotChanged, next, input.userId);
    return { lot: next, sampleIndex, added: true };
  });
}

// --- Readings ----------------------------------------------------------------

export type ReadingInput = {
  characteristicId: string;
  sampleIndex: number;
  numberValue?: number | null;
  result?: "pass" | "fail" | null;
  choiceValue?: string | null;
  gaugeId?: string | null;
  note?: string | null;
};

const isEmpty = (entry: ReadingInput) =>
  (entry.numberValue === null || entry.numberValue === undefined) &&
  !entry.result &&
  !entry.choiceValue?.trim();

/**
 * Saves readings of a lot that is not decided: each cell is set, or cleared
 * when it has no value. A gauge on a reading passes the workspace's gauge
 * gate (refused, or a warning to acknowledge). The first reading starts the
 * lot.
 */
export async function recordReadings(input: {
  lot: LotRow;
  userId: string;
  readings: readonly ReadingInput[];
  acknowledgedWarnings?: readonly string[];
}): Promise<LotRow> {
  const { readings } = input;
  if (readings.length === 0) throw bad("readings: at least one");
  if (readings.length > MAX_READINGS) {
    throw bad(`readings: ${MAX_READINGS} at most`);
  }
  const cells = new Set(
    readings.map((entry) => `${entry.characteristicId}|${entry.sampleIndex}`),
  );
  if (cells.size < readings.length) {
    throw bad("readings: name each cell once");
  }
  const characteristics = new Map(
    (await characteristicsOf([input.lot.planId])).map((row) => [row.id, row]),
  );
  // The gauge gate reads outside the transaction; one check per gauge.
  const gaugeStatus = new Map<string, string>();
  for (const entry of readings) {
    const rule = characteristics.get(entry.characteristicId);
    const samples = rule ? (input.lot.characteristicSamples[rule.key] ?? 0) : 0;
    if (!rule || samples === 0) {
      throw bad("characteristicId: not a characteristic this lot checks");
    }
    if (
      !Number.isInteger(entry.sampleIndex) ||
      entry.sampleIndex < 1 ||
      entry.sampleIndex > samples
    ) {
      throw bad(`sampleIndex: 1 to ${samples} for ${rule.name}`);
    }
    if (isEmpty(entry)) continue;
    if (rule.kind === "number") {
      if (
        typeof entry.numberValue !== "number" ||
        !Number.isFinite(entry.numberValue)
      ) {
        throw bad(`numberValue: a number for ${rule.name}`);
      }
    } else if (rule.kind === "pass_fail") {
      if (!entry.result) throw bad(`result: pass or fail for ${rule.name}`);
    } else {
      const choice = entry.choiceValue?.trim() ?? "";
      if (!rule.choices.includes(choice)) {
        throw bad(`choiceValue: one of the choices of ${rule.name}`);
      }
    }
    if (entry.gaugeId && !gaugeStatus.has(entry.gaugeId)) {
      gaugeStatus.set(
        entry.gaugeId,
        await checkGaugeUse({
          workspaceId: input.lot.workspaceId,
          gaugeId: entry.gaugeId,
          acknowledged: input.acknowledgedWarnings,
        }),
      );
    }
  }
  return inTransaction(async (context) => {
    const { tx } = context;
    const lot = await lockLot(tx, input.lot.id);
    if (lot.status !== "pending" && lot.status !== "in_progress") {
      throw conflict(
        lot.status === "in_review"
          ? "The lot waits for review. Send it back to change readings."
          : "The lot is decided",
      );
    }
    const now = new Date();
    for (const entry of readings) {
      const rule = characteristics.get(entry.characteristicId);
      if (!rule) continue;
      const cell = and(
        eq(inspectionMeasurementTable.lotId, lot.id),
        eq(inspectionMeasurementTable.characteristicId, entry.characteristicId),
        eq(inspectionMeasurementTable.sampleIndex, entry.sampleIndex),
      );
      if (isEmpty(entry)) {
        await tx.delete(inspectionMeasurementTable).where(cell);
        continue;
      }
      const values = {
        numberValue:
          rule.kind === "number" ? (entry.numberValue ?? null) : null,
        choiceValue:
          rule.kind === "choice" ? (entry.choiceValue?.trim() ?? null) : null,
        result: readingResult(rule, {
          numberValue: entry.numberValue,
          result: entry.result,
          choiceValue: entry.choiceValue,
        }),
        gaugeId: entry.gaugeId ?? null,
        gaugeStatus: entry.gaugeId
          ? (gaugeStatus.get(entry.gaugeId) ?? null)
          : null,
        note: entry.note?.trim().slice(0, 500) || null,
        recordedBy: input.userId,
        recordedAt: now,
      };
      await tx
        .insert(inspectionMeasurementTable)
        .values({
          workspaceId: lot.workspaceId,
          lotId: lot.id,
          characteristicId: entry.characteristicId,
          sampleIndex: entry.sampleIndex,
          ...values,
        })
        .onConflictDoUpdate({
          target: [
            inspectionMeasurementTable.lotId,
            inspectionMeasurementTable.characteristicId,
            inspectionMeasurementTable.sampleIndex,
          ],
          set: values,
        });
    }
    let next = lot;
    if (lot.status === "pending") {
      [next = lot] = await tx
        .update(inspectionLotTable)
        .set({ status: "in_progress", updatedAt: now })
        .where(eq(inspectionLotTable.id, lot.id))
        .returning();
      await history(tx, lot, "status_changed", input.userId, {
        status: { from: "pending", to: "in_progress" },
      });
    } else {
      await tx
        .update(inspectionLotTable)
        .set({ updatedAt: now })
        .where(eq(inspectionLotTable.id, lot.id));
    }
    const characteristicIds = [
      ...new Set(readings.map((entry) => entry.characteristicId)),
    ];
    announce(
      context,
      INSPECTION_EVENTS.measurementRecorded,
      next,
      input.userId,
      {
        characteristicIds,
      },
    );
    announce(context, INSPECTION_EVENTS.lotChanged, next, input.userId);
    return next;
  });
}

// --- Deciding ----------------------------------------------------------------

/** Writes the lot's final result; receipt lots settle their line with it. */
type Settle = (
  lot: LotRow,
  result: "accepted" | "rejected",
  write: (context: PostingContext) => Promise<void>,
) => Promise<{ rejectTransfer: { id: string; number: string } | null }>;

export type DecideInput = {
  lot: LotRow;
  userId: string;
  result: "accepted" | "rejected";
  /** Accept only this much and reject the rest; with accepted only. */
  acceptedQuantity?: string | null;
  note?: string | null;
  settle: Settle;
  /** The e-signature, when the workspace asks one for lot decisions. */
  sign?: SigningStep;
};

/** What a signed decision covers. */
function decisionContent(lot: LotRow) {
  return {
    lot: lot.number,
    status: lot.status,
    result: lot.proposedResult,
    acceptedQuantity: lot.acceptedQuantity,
    decidedBy: lot.decidedBy,
    decidedAt: lot.decidedAt,
    note: lot.decisionNote,
  };
}

/** What a partial acceptance rejects; null for a whole-lot result. */
export function rejectedPart(
  lot: Pick<LotRow, "acceptedQuantity" | "lotSize">,
): string | null {
  if (lot.acceptedQuantity === null) return null;
  const rest = addDecimal(lot.lotSize, `-${lot.acceptedQuantity}`);
  return compareDecimal(rest, "0") > 0 ? rest : null;
}

/**
 * A partial acceptance: above zero and below the lot size, with a reason.
 * Not for a final lot: which batch or piece holds the rejected part is not
 * known, so freeing the order's goods would free that part too.
 */
function assertPart(
  lot: Pick<LotRow, "lotSize" | "source">,
  result: "accepted" | "rejected",
  accepted: string | null,
  note: string | null,
) {
  if (accepted === null) return;
  if (result !== "accepted") {
    throw bad("acceptedQuantity: only with result accepted");
  }
  if (lot.source === "final") throw bad(FINAL_IS_WHOLE);
  if (
    compareDecimal(accepted, "0") <= 0 ||
    compareDecimal(accepted, lot.lotSize) >= 0
  ) {
    throw bad(
      "acceptedQuantity: more than zero and less than the lot size; accept or reject the whole lot otherwise",
    );
  }
  if (!note) throw bad("note: say why only a part of the lot is accepted");
}

const FINAL_IS_WHOLE =
  "A final inspection lot is accepted or rejected as a whole. Reject it, then accept the good batches again.";

async function currentVerdict(lot: LotRow, reader: Reader = db) {
  const [characteristics, measurements] = await Promise.all([
    characteristicsOf([lot.planId], reader),
    measurementsOf(lot.id, reader),
  ]);
  return {
    verdict: verdictOf(lot, characteristics, measurements),
    recorders: measurements.map((row) => row.recordedBy),
  };
}

function assertDecision(
  verdict: ReturnType<typeof verdictOf>,
  result: "accepted" | "rejected",
  note: string | null,
  partial = false,
) {
  if (result === "accepted") {
    // A partial acceptance is the answer to failing readings: the material
    // was sorted, and the reason says how. The readings still have to be in.
    if (!partial && verdict.rejectedBy.length > 0) {
      throw conflict("The readings reject this lot");
    }
    if (!verdict.complete) {
      throw conflict("Record every sample before accepting the lot");
    }
  } else if (verdict.rejectedBy.length === 0 && !note) {
    throw bad("note: say why the lot is rejected when its readings pass");
  }
}

/**
 * A person decides an open lot. Accepting needs every reading and, for the
 * whole lot, no characteristic over its reject number; rejecting against
 * passing readings needs a note. A lot whose plan asks a review waits for a second person;
 * otherwise the result is final and a receipt line settles with it.
 */
export async function decideLot(input: DecideInput): Promise<{
  lot: LotRow;
  rejectTransfer: { id: string; number: string } | null;
}> {
  const note = input.note?.trim().slice(0, 2000) || null;
  const check = (lot: LotRow) => {
    if (lot.status !== "pending" && lot.status !== "in_progress") {
      throw conflict(
        lot.status === "in_review"
          ? "The lot waits for review"
          : "The lot is decided",
      );
    }
  };
  check(input.lot);
  const accepted = input.acceptedQuantity?.trim() || null;
  assertPart(input.lot, input.result, accepted, note);
  if (accepted !== null) {
    await assertPieces(db, input.lot.workspaceId, input.lot.itemId, [accepted]);
  }
  const partial = accepted !== null;
  const { verdict } = await currentVerdict(input.lot);
  assertDecision(verdict, input.result, note, partial);
  await input.sign?.check({
    lot: input.lot.number,
    result: input.result,
    acceptedQuantity: accepted,
    note,
  });
  const now = new Date();
  if (input.lot.reviewRequired) {
    const lot = await inTransaction(async (context) => {
      const { tx } = context;
      const locked = await lockLot(tx, input.lot.id);
      check(locked);
      assertDecision(
        (await currentVerdict(locked, tx)).verdict,
        input.result,
        note,
        partial,
      );
      const [row = locked] = await tx
        .update(inspectionLotTable)
        .set({
          status: "in_review",
          proposedResult: input.result,
          acceptedQuantity: accepted,
          decidedBy: input.userId,
          decidedAt: now,
          decisionNote: note,
          reviewedBy: null,
          reviewedAt: null,
          reviewNote: null,
          updatedAt: now,
        })
        .where(eq(inspectionLotTable.id, locked.id))
        .returning();
      await input.sign?.save(tx, decisionContent(row));
      await history(tx, row, "decided", input.userId, {
        status: { from: locked.status, to: "in_review" },
        proposedResult: input.result,
        ...(accepted ? { acceptedQuantity: accepted } : {}),
      });
      announce(context, INSPECTION_EVENTS.lotDecided, row, input.userId, {
        result: input.result,
      });
      return row;
    });
    return { lot, rejectTransfer: null };
  }
  let decided: LotRow = input.lot;
  const { rejectTransfer } = await input.settle(
    { ...input.lot, acceptedQuantity: accepted },
    input.result,
    async (context) => {
      const { tx } = context;
      const locked = await lockLot(tx, input.lot.id);
      check(locked);
      assertDecision(
        (await currentVerdict(locked, tx)).verdict,
        input.result,
        note,
        partial,
      );
      const [row = locked] = await tx
        .update(inspectionLotTable)
        .set({
          status: input.result,
          proposedResult: input.result,
          acceptedQuantity: accepted,
          decidedBy: input.userId,
          decidedAt: now,
          decisionNote: note,
          updatedAt: now,
        })
        .where(eq(inspectionLotTable.id, locked.id))
        .returning();
      decided = row;
      await input.sign?.save(tx, decisionContent(row));
      await history(tx, row, "decided", input.userId, {
        status: { from: locked.status, to: input.result },
        ...(accepted ? { acceptedQuantity: accepted } : {}),
      });
      announce(context, INSPECTION_EVENTS.lotDecided, row, input.userId, {
        result: input.result,
      });
    },
  );
  return { lot: decided, rejectTransfer };
}

/**
 * A second person approves a lot's decision, or sends it back to be
 * measured again. Whoever recorded a reading in it or decided it may not
 * review it. Approving makes the result final (and settles a receipt line).
 * `beforeApprove` runs once the reviewer is cleared, for the e-signature.
 */
export async function reviewLot(input: {
  lot: LotRow;
  userId: string;
  approve: boolean;
  note?: string | null;
  settle: Settle;
  beforeApprove?: (lot: LotRow) => Promise<void>;
  /** In the approval's transaction, with the lot read under its lock. */
  onApproved?: (tx: Transaction, lot: LotRow) => Promise<void>;
}): Promise<{
  lot: LotRow;
  rejectTransfer: { id: string; number: string } | null;
}> {
  const note = input.note?.trim().slice(0, 2000) || null;
  const check = (lot: LotRow, recorders: readonly (string | null)[]) => {
    if (lot.status !== "in_review" || !lot.proposedResult) {
      throw conflict("The lot does not wait for review");
    }
    if (!mayReview(input.userId, lot, recorders)) {
      throw new HTTPException(403, {
        message:
          "A second person reviews the lot: not someone who recorded a reading in it or decided it",
      });
    }
  };
  check(input.lot, (await currentVerdict(input.lot)).recorders);
  const now = new Date();
  if (!input.approve) {
    if (!note) throw bad("note: say why the lot goes back");
    const lot = await inTransaction(async (context) => {
      const { tx } = context;
      const locked = await lockLot(tx, input.lot.id);
      check(locked, (await currentVerdict(locked, tx)).recorders);
      const [row = locked] = await tx
        .update(inspectionLotTable)
        .set({
          status: "in_progress",
          proposedResult: null,
          acceptedQuantity: null,
          decidedBy: null,
          decidedAt: null,
          reviewedBy: input.userId,
          reviewedAt: now,
          reviewNote: note,
          updatedAt: now,
        })
        .where(eq(inspectionLotTable.id, locked.id))
        .returning();
      await history(tx, row, "review_sent_back", input.userId, {
        status: { from: "in_review", to: "in_progress" },
      });
      announce(context, INSPECTION_EVENTS.lotReviewed, row, input.userId, {
        review: "sent_back",
        result: locked.proposedResult,
      });
      return row;
    });
    return { lot, rejectTransfer: null };
  }
  const result = input.lot.proposedResult as "accepted" | "rejected";
  // Proposed before final lots were decided as a whole: it can only go back.
  if (input.lot.source === "final" && input.lot.acceptedQuantity !== null) {
    throw conflict(`${FINAL_IS_WHOLE} Send it back first.`);
  }
  await input.beforeApprove?.(input.lot);
  let reviewed: LotRow = input.lot;
  const { rejectTransfer } = await input.settle(
    input.lot,
    result,
    async (context) => {
      const { tx } = context;
      const locked = await lockLot(tx, input.lot.id);
      check(locked, (await currentVerdict(locked, tx)).recorders);
      if (locked.proposedResult !== result) {
        throw conflict("The decision changed. Open the lot again.");
      }
      const [row = locked] = await tx
        .update(inspectionLotTable)
        .set({
          status: result,
          reviewedBy: input.userId,
          reviewedAt: now,
          reviewNote: note,
          updatedAt: now,
        })
        .where(eq(inspectionLotTable.id, locked.id))
        .returning();
      reviewed = row;
      await input.onApproved?.(tx, locked);
      await history(tx, row, "review_approved", input.userId, {
        status: { from: "in_review", to: result },
      });
      announce(context, INSPECTION_EVENTS.lotReviewed, row, input.userId, {
        review: "approved",
        result,
      });
    },
  );
  return { lot: reviewed, rejectTransfer };
}

/** Lots that settle nothing (operation, final, manual): one transaction. */
export const settleOnLot: Settle = async (lot, _result, write) => {
  await inTransaction(async (context) => {
    await write(context);
    if (lot.source === "final") await settleFinalOutput(context, lot.id);
  });
  return { rejectTransfer: null };
};

/** Cancels an open lot opened by hand, with a reason. */
export async function cancelLot(input: {
  lot: LotRow;
  userId: string;
  reason: string;
}): Promise<LotRow> {
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) throw bad("reason: say why the lot is cancelled");
  if (input.lot.source !== "manual") {
    throw conflict(
      "Only a lot opened by hand is cancelled here; others close with their source",
    );
  }
  return inTransaction(async (context) => {
    const locked = await lockLot(context.tx, input.lot.id);
    return cancelLocked(context, locked, input.userId, reason);
  });
}

async function cancelLocked(
  context: PostingContext,
  lot: LotRow,
  userId: string | null,
  reason: string,
): Promise<LotRow> {
  if (!(OPEN_STATUSES as readonly string[]).includes(lot.status)) {
    throw conflict("Only an open lot is cancelled");
  }
  const [row = lot] = await context.tx
    .update(inspectionLotTable)
    .set({ status: "cancelled", decisionNote: reason, updatedAt: new Date() })
    .where(eq(inspectionLotTable.id, lot.id))
    .returning();
  await history(context.tx, row, "cancelled", userId, {
    status: { from: lot.status, to: "cancelled" },
  });
  announce(context, INSPECTION_EVENTS.lotCancelled, row, userId);
  await releaseFinalOutput(context, row, userId);
  return row;
}

/**
 * Inside a posting: cancels the open lots of a source that went away (a
 * voided receipt, a cancelled work order). Decided lots stay as history.
 */
export async function cancelLotsOf(
  context: PostingContext,
  where: { documentId?: string; workOrderId?: string },
  userId: string | null,
  reason: string,
) {
  const condition = where.documentId
    ? eq(inspectionLotTable.documentId, where.documentId)
    : where.workOrderId
      ? eq(inspectionLotTable.workOrderId, where.workOrderId)
      : null;
  if (!condition) return;
  const lots = await context.tx
    .select()
    .from(inspectionLotTable)
    .where(
      and(condition, inArray(inspectionLotTable.status, [...OPEN_STATUSES])),
    )
    .for("update");
  for (const lot of lots) {
    await cancelLocked(context, lot, userId, reason);
  }
}

// --- NCR ---------------------------------------------------------------------

/** Stores the NCR a rejected lot opened. */
export async function linkIssue(
  lot: LotRow,
  issueId: string,
  userId: string,
): Promise<void> {
  await inTransaction(async (context) => {
    const locked = await lockLot(context.tx, lot.id);
    await context.tx
      .update(inspectionLotTable)
      .set({ qualityIssueId: issueId, updatedAt: new Date() })
      .where(eq(inspectionLotTable.id, locked.id));
    await history(context.tx, locked, "issue_opened", userId, null);
    announce(context, INSPECTION_EVENTS.lotChanged, locked, userId);
  });
}

/**
 * Opens an NCR for a rejected lot that is not a receipt line (those go
 * through the receipt's own NCR path, which also marks the line). A work
 * order's lot opens it in the order's project unless another is chosen.
 */
export async function openLotIssue(input: {
  lot: LotRow;
  userId: string;
  projectId?: string;
  hiddenProjectIds: readonly string[];
  probe: TaskCreateProbe;
}): Promise<{ issueId: string }> {
  const { lot } = input;
  const projectId =
    input.projectId ?? (await lotProjectId(lot.id)) ?? undefined;
  if (!projectId) {
    throw bad("projectId: choose a project for the NCR");
  }
  const labels = await lotLabels(lot.workspaceId, [lot]);
  const item = lot.itemId ? labels.items.get(lot.itemId) : undefined;
  const label = item ? `${item.number} ${item.name}` : "";
  // A partial acceptance's NCR is about the part it rejected.
  const quantity = Number(rejectedPart(lot) ?? lot.lotSize);
  const [characteristics, measurements] = await Promise.all([
    characteristicsOf([lot.planId]),
    measurementsOf(lot.id),
  ]);
  const { tallies } = verdictOf(lot, characteristics, measurements);
  const failed = new Set(
    tallies.filter((one) => one.failed > 0).map((one) => one.id),
  );
  const critical = characteristics.some(
    (one) => one.critical && failed.has(one.id),
  );
  const issue = await createIssue({
    workspaceId: lot.workspaceId,
    caller: { userId: input.userId, hidden: input.hiddenProjectIds },
    probe: input.probe,
    // The way back to the readings and to the order that made the goods.
    records: [
      { recordType: INSPECTION_LOT_RECORD_TYPE, recordId: lot.id },
      ...(lot.workOrderId
        ? [{ recordType: "work_order" as const, recordId: lot.workOrderId }]
        : []),
    ],
    body: {
      projectId,
      title: `${lot.number}${label ? ` · ${label}` : ""}`.slice(0, 200),
      source: lot.supplierId ? "supplier" : "internal",
      // As an inspection's NCR: what failed says how bad it is.
      ...(failed.size > 0 && {
        severity: critical ? ("critical" as const) : ("major" as const),
      }),
      quantity,
      lines: lot.itemId
        ? [
            {
              itemId: lot.itemId,
              description: label.slice(0, 200),
              quantity,
              note: lot.number,
            },
          ]
        : [],
    },
  });
  await linkIssue(lot, issue.id, input.userId);
  return { issueId: issue.id };
}

/** Whether a lot of a receipt line still waits (for the put-away gate). */
export function isOpen(lot: Pick<LotRow, "status">) {
  return (OPEN_STATUSES as readonly string[]).includes(lot.status);
}
