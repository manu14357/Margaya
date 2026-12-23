import { createId } from "@paralleldrive/cuid2";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  gaugeTable,
  type INSPECTION_CHARACTERISTIC_KINDS,
  type INSPECTION_FREQUENCIES,
  type INSPECTION_PLAN_USAGES,
  type INSPECTION_SAMPLING_RULES,
  type InspectionPlanParameter,
  inspectionLotTable,
  inspectionPlanCharacteristicTable,
  inspectionPlanTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  registerItemTable,
  supplierTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { assertItemsAppOn } from "../item/platform";
import { takeNextNumber } from "../numbering/service";
import { recordEvent } from "../record-event";
import { assertWorkspaceAppEnabled } from "../workspace-app/gate";
import { lineageOf } from "./method-operations";
import type { AqlLevel, SamplingRule } from "./sampling";
import {
  INSPECTION_EVENTS,
  INSPECTION_PLAN_RECORD_TYPE,
  type InspectionPlanEvent,
} from "./types";

// Inspection plans: one family per plan, a draft to edit, one active
// revision that lots read, archived revisions kept for the lots that used
// them. Every path (web, API keys, MCP) goes through these functions.

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;

export type PlanRow = typeof inspectionPlanTable.$inferSelect;
export type CharacteristicRow =
  typeof inspectionPlanCharacteristicTable.$inferSelect;
export type PlanUsage = (typeof INSPECTION_PLAN_USAGES)[number];

export const PLAN_NOT_FOUND = "Inspection plan not found";
export const MAX_CHARACTERISTICS = 100;

const conflict = (message: string) => new HTTPException(409, { message });
const bad = (message: string) => new HTTPException(400, { message });

export type CharacteristicInput = {
  /** Kept from the revision it came from; a new characteristic has none. */
  key?: string | null;
  name: string;
  kind: (typeof INSPECTION_CHARACTERISTIC_KINDS)[number];
  nominal?: number | null;
  lowerLimit?: number | null;
  upperLimit?: number | null;
  unit?: string | null;
  choices?: string[];
  acceptedChoices?: string[];
  method?: string | null;
  gaugeKind?: string | null;
  gaugeId?: string | null;
  frequency?: (typeof INSPECTION_FREQUENCIES)[number];
  frequencyN?: number | null;
  critical?: boolean;
  reactionPlan?: string | null;
  /**
   * The balloon it was made from (drawing/plan.ts). Left out, as every form
   * does, the characteristic of the same key keeps the one it has.
   */
  balloon?: { number: number; drawingId: string } | null;
};

export type PlanInput = {
  name: string;
  description?: string | null;
  parameters?: InspectionPlanParameter[];
  usage: PlanUsage;
  itemId?: string | null;
  operationId?: string | null;
  supplierId?: string | null;
  samplingRule?: (typeof INSPECTION_SAMPLING_RULES)[number];
  sampleCount?: number | null;
  samplePercent?: number | null;
  aqlLevel?: AqlLevel | null;
  aqlValue?: number | null;
  reviewRequired?: boolean;
  characteristics?: CharacteristicInput[];
};

/** The rule a plan samples with, for sampling.ts. */
export function samplingRuleOf(
  plan: Pick<
    PlanRow,
    "samplingRule" | "sampleCount" | "samplePercent" | "aqlLevel" | "aqlValue"
  >,
): SamplingRule {
  switch (plan.samplingRule) {
    case "first_n":
      return { rule: "first_n", count: plan.sampleCount ?? 1 };
    case "percent":
      return { rule: "percent", percent: plan.samplePercent ?? 100 };
    case "aql":
      return {
        rule: "aql",
        level: (plan.aqlLevel ?? "II") as AqlLevel,
        aql: plan.aqlValue ?? 1,
      };
    default:
      return { rule: "all" };
  }
}

/** Throws unless the plan is a draft (only drafts are edited). */
function assertDraft(plan: PlanRow) {
  if (plan.status !== "draft") {
    throw conflict(
      "Only a draft is edited. Make a new revision to change this plan.",
    );
  }
}

/**
 * Checks what the plan is attached to: the apps it needs are on, and the
 * item, operation and supplier belong to the workspace (an operation to one
 * of the item's make methods).
 */
async function checkTarget(
  workspaceId: string,
  input: Pick<PlanInput, "usage" | "itemId" | "operationId" | "supplierId">,
) {
  const itemId = input.itemId ?? null;
  const operationId = input.operationId ?? null;
  const supplierId = input.supplierId ?? null;
  if (input.usage === "receipt") {
    if (!itemId && !supplierId) {
      throw bad("itemId: a receipt plan names an item, a supplier or both");
    }
    if (operationId) throw bad("operationId: only an operation plan has one");
  } else {
    if (!itemId) throw bad("itemId: choose the item");
    if (supplierId) throw bad("supplierId: only a receipt plan has one");
    if (input.usage === "operation" && !operationId) {
      throw bad("operationId: choose the operation");
    }
    if (input.usage === "final" && operationId) {
      throw bad("operationId: only an operation plan has one");
    }
  }
  if (itemId) {
    await assertItemsAppOn(workspaceId);
    const [item] = await db
      .select({ id: itemTable.id })
      .from(itemTable)
      .where(
        and(eq(itemTable.id, itemId), eq(itemTable.workspaceId, workspaceId)),
      )
      .limit(1);
    if (!item) throw new HTTPException(404, { message: "Item not found" });
  }
  if (operationId) {
    const [operation] = await db
      .select({ id: itemMethodOperationTable.id })
      .from(itemMethodOperationTable)
      .innerJoin(
        itemMethodTable,
        eq(itemMethodTable.id, itemMethodOperationTable.methodId),
      )
      .where(
        and(
          eq(itemMethodOperationTable.id, operationId),
          eq(itemMethodTable.itemId, itemId ?? ""),
          eq(itemMethodTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!operation) {
      throw new HTTPException(404, {
        message: "Operation not found on the item's make methods",
      });
    }
  }
  if (supplierId) {
    await assertWorkspaceAppEnabled(workspaceId, "purchasing");
    const [supplier] = await db
      .select({ id: supplierTable.id })
      .from(supplierTable)
      .where(
        and(
          eq(supplierTable.id, supplierId),
          eq(supplierTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!supplier)
      throw new HTTPException(404, { message: "Supplier not found" });
  }
}

function checkSampling(input: PlanInput) {
  const rule = input.samplingRule ?? "all";
  if (rule === "first_n" && !input.sampleCount) {
    throw bad("sampleCount: how many to sample");
  }
  if (rule === "percent" && !input.samplePercent) {
    throw bad("samplePercent: what share of the lot to sample");
  }
  if (rule === "aql" && (!input.aqlLevel || input.aqlValue == null)) {
    throw bad("aqlValue: choose the inspection level and the AQL");
  }
}

/** Trims and checks the characteristics; returns rows without plan ids. */
async function prepareCharacteristics(
  workspaceId: string,
  inputs: readonly CharacteristicInput[],
) {
  if (inputs.length > MAX_CHARACTERISTICS) {
    throw bad(`characteristics: ${MAX_CHARACTERISTICS} at most`);
  }
  const keys = new Set<string>();
  const gaugeIds = [...new Set(inputs.flatMap((input) => input.gaugeId ?? []))];
  if (gaugeIds.length > 0) {
    const gauges = await db
      .select({ id: gaugeTable.registerItemId })
      .from(gaugeTable)
      .where(
        and(
          eq(gaugeTable.workspaceId, workspaceId),
          inArray(gaugeTable.registerItemId, gaugeIds),
        ),
      );
    if (gauges.length !== gaugeIds.length) {
      throw bad("gaugeId: not a gauge of this workspace");
    }
  }
  return inputs.map((input, position) => {
    const key = input.key?.trim() || createId();
    if (keys.has(key)) throw bad("characteristics: a key is used twice");
    keys.add(key);
    const name = input.name.trim();
    if (!name) throw bad(`characteristics.${position}.name: required`);
    const choices = [
      ...new Set((input.choices ?? []).map((v) => v.trim()).filter(Boolean)),
    ];
    const accepted = [
      ...new Set(
        (input.acceptedChoices ?? []).map((v) => v.trim()).filter(Boolean),
      ),
    ];
    if (input.kind === "choice") {
      if (choices.length < 2) {
        throw bad(`characteristics.${position}.choices: two or more`);
      }
      if (
        accepted.length === 0 ||
        accepted.some((value) => !choices.includes(value))
      ) {
        throw bad(
          `characteristics.${position}.acceptedChoices: pick the choices that pass`,
        );
      }
    }
    const isNumber = input.kind === "number";
    const lower = isNumber ? (input.lowerLimit ?? null) : null;
    const upper = isNumber ? (input.upperLimit ?? null) : null;
    if (lower !== null && upper !== null && lower > upper) {
      throw bad(
        `characteristics.${position}.lowerLimit: above the upper limit`,
      );
    }
    const frequency = input.frequency ?? "every_lot";
    if (
      frequency === "every_nth_lot" &&
      !(input.frequencyN && input.frequencyN >= 2)
    ) {
      throw bad(`characteristics.${position}.frequencyN: 2 or more`);
    }
    return {
      workspaceId,
      key,
      position,
      name,
      kind: input.kind,
      nominal: isNumber ? (input.nominal ?? null) : null,
      lowerLimit: lower,
      upperLimit: upper,
      unit: isNumber ? input.unit?.trim() || null : null,
      choices: input.kind === "choice" ? choices : [],
      acceptedChoices: input.kind === "choice" ? accepted : [],
      method: input.method?.trim() || null,
      gaugeKind: input.gaugeKind?.trim() || null,
      gaugeId: input.gaugeId ?? null,
      frequency,
      frequencyN:
        frequency === "every_nth_lot" ? (input.frequencyN ?? null) : null,
      critical: input.critical ?? false,
      reactionPlan: input.reactionPlan?.trim() || null,
      balloon: input.balloon,
    };
  });
}

/** The rows to write: each on its balloon, given now or held before. */
function characteristicRows(
  planId: string,
  entries: Awaited<ReturnType<typeof prepareCharacteristics>>,
  before: readonly Pick<
    CharacteristicRow,
    "key" | "balloonNumber" | "drawingId"
  >[] = [],
) {
  const held = new Map(before.map((row) => [row.key, row]));
  return entries.map(({ balloon, ...entry }) => {
    const kept = held.get(entry.key);
    return {
      ...entry,
      planId,
      balloonNumber:
        balloon === undefined
          ? (kept?.balloonNumber ?? null)
          : (balloon?.number ?? null),
      drawingId:
        balloon === undefined
          ? (kept?.drawingId ?? null)
          : (balloon?.drawingId ?? null),
    };
  });
}

function planEvent(
  plan: PlanRow,
  userId: string | null,
  change: InspectionPlanEvent["change"],
) {
  const event: InspectionPlanEvent = {
    workspaceId: plan.workspaceId,
    userId,
    planId: plan.id,
    familyId: plan.familyId,
    number: plan.number,
    revision: plan.revision,
    status: plan.status,
    change,
  };
  void publishEvent(INSPECTION_EVENTS.planChanged, event);
}

function history(
  tx: Transaction,
  plan: Pick<PlanRow, "workspaceId" | "id">,
  actorId: string | null,
  action: string,
  changes: Record<string, unknown> | null = null,
) {
  return recordEvent(tx, {
    workspaceId: plan.workspaceId,
    recordType: INSPECTION_PLAN_RECORD_TYPE,
    recordId: plan.id,
    action,
    actorId,
    changes,
  });
}

export async function findPlan(
  planId: string,
  reader: Reader = db,
): Promise<PlanRow | null> {
  const [plan] = await reader
    .select()
    .from(inspectionPlanTable)
    .where(eq(inspectionPlanTable.id, planId))
    .limit(1);
  return plan ?? null;
}

async function lockPlan(tx: Transaction, planId: string): Promise<PlanRow> {
  const [plan] = await tx
    .select()
    .from(inspectionPlanTable)
    .where(eq(inspectionPlanTable.id, planId))
    .for("update")
    .limit(1);
  if (!plan) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
  return plan;
}

export async function createPlan(
  workspaceId: string,
  userId: string,
  input: PlanInput,
): Promise<PlanRow> {
  await checkTarget(workspaceId, input);
  checkSampling(input);
  const characteristics = await prepareCharacteristics(
    workspaceId,
    input.characteristics ?? [],
  );
  const plan = await db.transaction(async (tx) => {
    const id = createId();
    const number = await takeNextNumber(tx, {
      workspaceId,
      sequenceKey: INSPECTION_PLAN_RECORD_TYPE,
    });
    const [row] = await tx
      .insert(inspectionPlanTable)
      .values({
        id,
        workspaceId,
        familyId: id,
        number,
        ...planFields(input),
        createdBy: userId,
      })
      .returning();
    if (!row) throw new Error("The plan was not saved");
    if (characteristics.length > 0) {
      await tx
        .insert(inspectionPlanCharacteristicTable)
        .values(characteristicRows(id, characteristics));
    }
    await history(tx, row, userId, "created");
    return row;
  });
  planEvent(plan, userId, "created");
  return plan;
}

function planFields(input: PlanInput) {
  const rule = input.samplingRule ?? "all";
  return {
    name: input.name.trim(),
    description: input.description?.trim() || null,
    parameters: (input.parameters ?? []).map((row) => ({
      name: row.name.trim(),
      value: row.value.trim(),
    })),
    usage: input.usage,
    itemId: input.itemId ?? null,
    operationId:
      input.usage === "operation" ? (input.operationId ?? null) : null,
    supplierId: input.usage === "receipt" ? (input.supplierId ?? null) : null,
    samplingRule: rule,
    sampleCount: rule === "first_n" ? (input.sampleCount ?? null) : null,
    samplePercent: rule === "percent" ? (input.samplePercent ?? null) : null,
    aqlLevel: rule === "aql" ? (input.aqlLevel ?? null) : null,
    aqlValue: rule === "aql" ? (input.aqlValue ?? null) : null,
    reviewRequired: input.reviewRequired ?? false,
  };
}

/** Saves a draft: the fields given, and the whole list of characteristics. */
export async function updatePlan(
  plan: PlanRow,
  userId: string,
  input: Partial<PlanInput>,
): Promise<PlanRow> {
  assertDraft(plan);
  const merged: PlanInput = {
    name: input.name ?? plan.name,
    description:
      input.description === undefined ? plan.description : input.description,
    parameters: input.parameters ?? plan.parameters,
    usage: input.usage ?? plan.usage,
    itemId: input.itemId === undefined ? plan.itemId : input.itemId,
    operationId:
      input.operationId === undefined ? plan.operationId : input.operationId,
    supplierId:
      input.supplierId === undefined ? plan.supplierId : input.supplierId,
    samplingRule: input.samplingRule ?? plan.samplingRule,
    sampleCount:
      input.sampleCount === undefined ? plan.sampleCount : input.sampleCount,
    samplePercent:
      input.samplePercent === undefined
        ? plan.samplePercent
        : input.samplePercent,
    aqlLevel:
      input.aqlLevel === undefined
        ? (plan.aqlLevel as AqlLevel | null)
        : input.aqlLevel,
    aqlValue: input.aqlValue === undefined ? plan.aqlValue : input.aqlValue,
    reviewRequired: input.reviewRequired ?? plan.reviewRequired,
  };
  if (plan.revision > 1) {
    // A later revision checks the same thing: what it is attached to stays.
    merged.usage = plan.usage;
    merged.itemId = plan.itemId;
    merged.operationId = plan.operationId;
    merged.supplierId = plan.supplierId;
  }
  await checkTarget(plan.workspaceId, merged);
  checkSampling(merged);
  const characteristics = input.characteristics
    ? await prepareCharacteristics(plan.workspaceId, input.characteristics)
    : null;
  const saved = await db.transaction(async (tx) => {
    const locked = await lockPlan(tx, plan.id);
    assertDraft(locked);
    const [row] = await tx
      .update(inspectionPlanTable)
      .set({ ...planFields(merged), updatedAt: new Date() })
      .where(eq(inspectionPlanTable.id, plan.id))
      .returning();
    if (!row) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
    if (characteristics) {
      const before = await tx
        .delete(inspectionPlanCharacteristicTable)
        .where(eq(inspectionPlanCharacteristicTable.planId, plan.id))
        .returning();
      if (characteristics.length > 0) {
        await tx
          .insert(inspectionPlanCharacteristicTable)
          .values(characteristicRows(plan.id, characteristics, before));
      }
    }
    const changed = Object.keys(input).filter(
      (key) => key !== "characteristics",
    );
    await history(tx, row, userId, "updated", {
      ...Object.fromEntries(changed.map((key) => [key, true])),
      ...(characteristics ? { characteristics: characteristics.length } : {}),
    });
    return row;
  });
  planEvent(saved, userId, "updated");
  return saved;
}

/**
 * Makes a draft the active revision of its family; the one active before
 * is archived. Refused without characteristics, or while another plan is
 * active for the same item, operation and supplier.
 */
export async function activatePlan(
  plan: PlanRow,
  userId: string,
): Promise<PlanRow> {
  const saved = await db.transaction(async (tx) => {
    const locked = await lockPlan(tx, plan.id);
    assertDraft(locked);
    const [count] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(inspectionPlanCharacteristicTable)
      .where(eq(inspectionPlanCharacteristicTable.planId, plan.id));
    if (!count || count.count === 0) {
      throw conflict("Add at least one characteristic first");
    }
    await checkTarget(locked.workspaceId, locked);
    const now = new Date();
    await tx
      .update(inspectionPlanTable)
      .set({ status: "archived", archivedAt: now, updatedAt: now })
      .where(
        and(
          eq(inspectionPlanTable.familyId, locked.familyId),
          eq(inspectionPlanTable.status, "active"),
        ),
      );
    const clash = await tx
      .select({ number: inspectionPlanTable.number })
      .from(inspectionPlanTable)
      .where(
        and(
          eq(inspectionPlanTable.workspaceId, locked.workspaceId),
          eq(inspectionPlanTable.status, "active"),
          eq(inspectionPlanTable.usage, locked.usage),
          sameTarget(locked),
        ),
      )
      .limit(1);
    if (clash[0]) {
      throw conflict(
        `${clash[0].number} is active for the same target. Archive it first.`,
      );
    }
    const [row] = await tx
      .update(inspectionPlanTable)
      .set({
        status: "active",
        activatedAt: now,
        activatedBy: userId,
        updatedAt: now,
      })
      .where(eq(inspectionPlanTable.id, plan.id))
      .returning();
    if (!row) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
    await history(tx, row, userId, "activated", { revision: row.revision });
    return row;
  });
  planEvent(saved, userId, "activated");
  return saved;
}

function sameTarget(
  plan: Pick<PlanRow, "itemId" | "operationId" | "supplierId">,
) {
  const match = (
    column:
      | typeof inspectionPlanTable.itemId
      | typeof inspectionPlanTable.operationId
      | typeof inspectionPlanTable.supplierId,
    value: string | null,
  ) => (value === null ? isNull(column) : eq(column, value));
  return and(
    match(inspectionPlanTable.itemId, plan.itemId),
    match(inspectionPlanTable.operationId, plan.operationId),
    match(inspectionPlanTable.supplierId, plan.supplierId),
  );
}

/** A new draft copied from the family's newest revision. */
export async function revisePlan(
  plan: PlanRow,
  userId: string,
): Promise<PlanRow> {
  const saved = await db.transaction(async (tx) => {
    await lockPlan(tx, plan.familyId);
    const revisions = await tx
      .select()
      .from(inspectionPlanTable)
      .where(eq(inspectionPlanTable.familyId, plan.familyId))
      .orderBy(desc(inspectionPlanTable.revision));
    if (revisions.some((row) => row.status === "draft")) {
      throw conflict("This plan has a draft already");
    }
    const newest = revisions[0];
    if (!newest) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
    const id = createId();
    const {
      id: _id,
      revision,
      status: _status,
      activatedAt: _a,
      activatedBy: _b,
      archivedAt: _c,
      createdAt: _d,
      updatedAt: _e,
      createdBy: _f,
      ...copied
    } = newest;
    const [row] = await tx
      .insert(inspectionPlanTable)
      .values({
        ...copied,
        id,
        revision: revision + 1,
        status: "draft",
        createdBy: userId,
      })
      .returning();
    if (!row) throw new Error("The revision was not saved");
    const characteristics = await tx
      .select()
      .from(inspectionPlanCharacteristicTable)
      .where(eq(inspectionPlanCharacteristicTable.planId, newest.id))
      .orderBy(asc(inspectionPlanCharacteristicTable.position));
    if (characteristics.length > 0) {
      await tx.insert(inspectionPlanCharacteristicTable).values(
        characteristics.map(
          ({ id: _cid, createdAt: _at, planId: _p, ...rest }) => ({
            ...rest,
            planId: id,
          }),
        ),
      );
    }
    await history(tx, row, userId, "revised", { from: revision });
    return row;
  });
  planEvent(saved, userId, "revised");
  return saved;
}

/** Stops an active plan: no new lots open with it. */
export async function archivePlan(
  plan: PlanRow,
  userId: string,
): Promise<PlanRow> {
  const saved = await db.transaction(async (tx) => {
    const locked = await lockPlan(tx, plan.id);
    if (locked.status !== "active") {
      throw conflict(
        locked.status === "draft"
          ? "A draft is deleted, not archived"
          : "This revision is archived already",
      );
    }
    const now = new Date();
    const [row] = await tx
      .update(inspectionPlanTable)
      .set({ status: "archived", archivedAt: now, updatedAt: now })
      .where(eq(inspectionPlanTable.id, plan.id))
      .returning();
    if (!row) throw new HTTPException(404, { message: PLAN_NOT_FOUND });
    await history(tx, row, userId, "archived");
    return row;
  });
  planEvent(saved, userId, "archived");
  return saved;
}

/** Deletes a draft (a revision that never opened a lot). */
export async function deletePlan(plan: PlanRow, userId: string) {
  await db.transaction(async (tx) => {
    const locked = await lockPlan(tx, plan.id);
    if (locked.status !== "draft") {
      throw conflict("Only a draft is deleted; archive an active plan");
    }
    const [lot] = await tx
      .select({ id: inspectionLotTable.id })
      .from(inspectionLotTable)
      .where(eq(inspectionLotTable.planId, plan.id))
      .limit(1);
    if (lot) throw conflict("Lots used this revision");
    await tx
      .delete(inspectionPlanTable)
      .where(eq(inspectionPlanTable.id, plan.id));
  });
  planEvent(plan, userId, "deleted");
  return { deleted: true as const };
}

export async function characteristicsOf(
  planIds: readonly string[],
  reader: Reader = db,
): Promise<CharacteristicRow[]> {
  if (planIds.length === 0) return [];
  return reader
    .select()
    .from(inspectionPlanCharacteristicTable)
    .where(inArray(inspectionPlanCharacteristicTable.planId, [...planIds]))
    .orderBy(
      asc(inspectionPlanCharacteristicTable.planId),
      asc(inspectionPlanCharacteristicTable.position),
    );
}

/** Labels of what plans are attached to, for lists and pages. */
export async function targetLabels(
  workspaceId: string,
  rows: readonly Pick<PlanRow, "itemId" | "operationId" | "supplierId">[],
) {
  const itemIds = [...new Set(rows.flatMap((row) => row.itemId ?? []))];
  const operationIds = [
    ...new Set(rows.flatMap((row) => row.operationId ?? [])),
  ];
  const supplierIds = [...new Set(rows.flatMap((row) => row.supplierId ?? []))];
  const [items, operations, suppliers] = await Promise.all([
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
    operationIds.length
      ? db
          .select({
            id: itemMethodOperationTable.id,
            name: itemMethodOperationTable.name,
            position: itemMethodOperationTable.position,
          })
          .from(itemMethodOperationTable)
          .where(
            and(
              eq(itemMethodOperationTable.workspaceId, workspaceId),
              inArray(itemMethodOperationTable.id, operationIds),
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
  ]);
  return {
    items: new Map(items.map((row) => [row.id, row])),
    operations: new Map(operations.map((row) => [row.id, row])),
    suppliers: new Map(suppliers.map((row) => [row.id, row])),
  };
}

export type PlanListQuery = {
  status?: "draft" | "active" | "archived" | "current";
  usage?: PlanUsage;
  itemId?: string;
  supplierId?: string;
  q?: string;
};

/**
 * Plans of a workspace. "current" (the default) lists each family's draft
 * and active revision; a status lists only revisions in it.
 */
export async function listPlans(workspaceId: string, query: PlanListQuery) {
  const conditions: (SQL | undefined)[] = [
    eq(inspectionPlanTable.workspaceId, workspaceId),
  ];
  const status = query.status ?? "current";
  conditions.push(
    status === "current"
      ? inArray(inspectionPlanTable.status, ["draft", "active"])
      : eq(inspectionPlanTable.status, status),
  );
  if (query.usage) conditions.push(eq(inspectionPlanTable.usage, query.usage));
  if (query.itemId)
    conditions.push(eq(inspectionPlanTable.itemId, query.itemId));
  if (query.supplierId) {
    conditions.push(eq(inspectionPlanTable.supplierId, query.supplierId));
  }
  if (query.q?.trim()) {
    const pattern = `%${query.q.trim().replace(/[%_\\]/g, "\\$&")}%`;
    conditions.push(
      or(
        ilike(inspectionPlanTable.number, pattern),
        ilike(inspectionPlanTable.name, pattern),
      ),
    );
  }
  const rows = await db
    .select({
      plan: inspectionPlanTable,
      characteristicCount: sql<number>`(select count(*)::int from ${inspectionPlanCharacteristicTable} c where c.plan_id = ${inspectionPlanTable.id})`,
    })
    .from(inspectionPlanTable)
    .where(and(...conditions))
    .orderBy(
      desc(inspectionPlanTable.number),
      desc(inspectionPlanTable.revision),
    )
    .limit(500);
  const labels = await targetLabels(
    workspaceId,
    rows.map((row) => row.plan),
  );
  return {
    plans: rows.map(({ plan, characteristicCount }) => ({
      ...planView(plan, labels),
      characteristicCount,
    })),
  };
}

type Labels = Awaited<ReturnType<typeof targetLabels>>;

export function planView(plan: PlanRow, labels: Labels) {
  const item = plan.itemId ? labels.items.get(plan.itemId) : undefined;
  const operation = plan.operationId
    ? labels.operations.get(plan.operationId)
    : undefined;
  const supplier = plan.supplierId
    ? labels.suppliers.get(plan.supplierId)
    : undefined;
  return {
    id: plan.id,
    familyId: plan.familyId,
    number: plan.number,
    revision: plan.revision,
    status: plan.status,
    name: plan.name,
    description: plan.description,
    parameters: plan.parameters ?? [],
    usage: plan.usage,
    item: item
      ? {
          id: item.id,
          number: item.number,
          name: item.name,
          revision: item.revision,
        }
      : null,
    operation: operation
      ? { id: operation.id, name: operation.name, position: operation.position }
      : null,
    supplier: supplier
      ? { id: supplier.id, number: supplier.number, name: supplier.name }
      : null,
    samplingRule: plan.samplingRule,
    sampleCount: plan.sampleCount,
    samplePercent: plan.samplePercent,
    aqlLevel: plan.aqlLevel,
    aqlValue: plan.aqlValue,
    reviewRequired: plan.reviewRequired,
    activatedAt: plan.activatedAt,
    archivedAt: plan.archivedAt,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
  };
}

/** A plan with its characteristics and the family's revisions. */
export async function planDetail(plan: PlanRow) {
  const [labels, characteristics, revisions, gauges, lots] = await Promise.all([
    targetLabels(plan.workspaceId, [plan]),
    characteristicsOf([plan.id]),
    db
      .select({
        id: inspectionPlanTable.id,
        revision: inspectionPlanTable.revision,
        status: inspectionPlanTable.status,
        activatedAt: inspectionPlanTable.activatedAt,
        archivedAt: inspectionPlanTable.archivedAt,
      })
      .from(inspectionPlanTable)
      .where(eq(inspectionPlanTable.familyId, plan.familyId))
      .orderBy(desc(inspectionPlanTable.revision)),
    db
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
      .innerJoin(
        inspectionPlanCharacteristicTable,
        eq(
          inspectionPlanCharacteristicTable.gaugeId,
          gaugeTable.registerItemId,
        ),
      )
      .where(eq(inspectionPlanCharacteristicTable.planId, plan.id)),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(inspectionLotTable)
      .where(eq(inspectionLotTable.planId, plan.id)),
  ]);
  const gaugeById = new Map(gauges.map((row) => [row.id, row]));
  return {
    ...planView(plan, labels),
    lotCount: lots[0]?.count ?? 0,
    characteristics: characteristics.map((row) =>
      characteristicView(row, gaugeById),
    ),
    revisions,
  };
}

export function characteristicView(
  row: CharacteristicRow,
  gauges: ReadonlyMap<string, { id: string; name: string; number: string }>,
) {
  const gauge = row.gaugeId ? gauges.get(row.gaugeId) : undefined;
  return {
    id: row.id,
    key: row.key,
    position: row.position,
    name: row.name,
    kind: row.kind,
    nominal: row.nominal,
    lowerLimit: row.lowerLimit,
    upperLimit: row.upperLimit,
    unit: row.unit,
    choices: row.choices,
    acceptedChoices: row.acceptedChoices,
    method: row.method,
    gaugeKind: row.gaugeKind,
    gauge: gauge
      ? { id: gauge.id, name: gauge.name, number: gauge.number }
      : null,
    frequency: row.frequency,
    frequencyN: row.frequencyN,
    critical: row.critical,
    reactionPlan: row.reactionPlan,
    balloonNumber: row.balloonNumber,
    drawingId: row.drawingId,
  };
}

// --- Which plan a source uses ----------------------------------------------

const activeOf = (workspaceId: string, usage: PlanUsage) =>
  and(
    eq(inspectionPlanTable.workspaceId, workspaceId),
    eq(inspectionPlanTable.status, "active"),
    eq(inspectionPlanTable.usage, usage),
  );

/**
 * The receipt plan of each item from a supplier: the plan for the item from
 * that supplier, else the item's own plan, else the supplier's plan for
 * anything it sends.
 */
export async function receiptPlansFor(
  reader: Reader,
  workspaceId: string,
  itemIds: readonly string[],
  supplierId: string | null,
): Promise<Map<string, PlanRow>> {
  if (itemIds.length === 0) return new Map();
  const rows = await reader
    .select()
    .from(inspectionPlanTable)
    .where(
      and(
        activeOf(workspaceId, "receipt"),
        or(
          inArray(inspectionPlanTable.itemId, [...itemIds]),
          supplierId
            ? and(
                isNull(inspectionPlanTable.itemId),
                eq(inspectionPlanTable.supplierId, supplierId),
              )
            : sql`false`,
        ),
      ),
    );
  const found = new Map<string, PlanRow>();
  for (const itemId of itemIds) {
    const own = rows.filter((row) => row.itemId === itemId);
    const plan =
      own.find((row) => supplierId && row.supplierId === supplierId) ??
      own.find((row) => row.supplierId === null) ??
      rows.find((row) => row.itemId === null && row.supplierId === supplierId);
    if (plan) found.set(itemId, plan);
  }
  return found;
}

/** The active plan for an item's operation, or for its finished orders. */
export async function productionPlanFor(
  reader: Reader,
  workspaceId: string,
  input: { itemId: string; methodOperationId?: string | null },
): Promise<PlanRow | null> {
  const usage: PlanUsage = input.methodOperationId ? "operation" : "final";
  const ofItem = and(
    activeOf(workspaceId, usage),
    eq(inspectionPlanTable.itemId, input.itemId),
  );
  if (!input.methodOperationId) {
    const [plan] = await reader
      .select()
      .from(inspectionPlanTable)
      .where(and(ofItem, isNull(inspectionPlanTable.operationId)))
      .limit(1);
    return plan ?? null;
  }
  // The order may come from another version of the method than the plan's.
  // A plan for a version still being drafted counts for that version only.
  const exact = eq(inspectionPlanTable.operationId, input.methodOperationId);
  const [found] = await reader
    .select({ plan: inspectionPlanTable })
    .from(inspectionPlanTable)
    .innerJoin(
      itemMethodOperationTable,
      eq(itemMethodOperationTable.id, inspectionPlanTable.operationId),
    )
    .innerJoin(
      itemMethodTable,
      eq(itemMethodTable.id, itemMethodOperationTable.methodId),
    )
    .where(
      and(
        ofItem,
        eq(
          itemMethodOperationTable.lineageId,
          lineageOf(input.methodOperationId),
        ),
        or(exact, ne(itemMethodTable.status, "draft")),
      ),
    )
    .orderBy(desc(exact), desc(sql`(${itemMethodTable.status} = 'active')`))
    .limit(1);
  return found?.plan ?? null;
}
