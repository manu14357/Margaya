import { compareDecimal, divideDecimal } from "@margaya/apps";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import db from "../database";
import {
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemTable,
  workOrderMaterialTable,
  workOrderOperationTable,
} from "../database/schema";
import {
  addLine,
  deleteLine,
  reorderLines,
  updateLine,
} from "../item-method/lines";
import { createMethod, deleteMethod } from "../item-method/methods";
import {
  addOperation,
  deleteOperation,
  type OperationInput,
  reorderOperations,
  updateOperation,
} from "../item-method/routing";
import { orderHistory } from "./action";
import { loadWorkOrder } from "./service";

// A work order's routing and parts list, changed on the order, written back
// to its item as a new draft method. It starts as a copy of the version the
// order came from, so steps, tools, parameters and kits stay, and only what
// differs is changed, each through the method's own write functions with
// their checks. Nothing activates it: whoever releases methods decides. A
// failure removes the half-made draft again.

type Call = {
  workspaceId: string;
  userId: string;
  orderId: string;
  acknowledgedWarnings?: string[];
  hiddenProjectIds: readonly string[];
};

export type SavedMethod = {
  methodId: string;
  version: number;
  operations: { added: number; changed: number; removed: number };
  lines: { added: number; changed: number; removed: number };
};

type WorkOperation = typeof workOrderOperationTable.$inferSelect;
type WorkMaterial = typeof workOrderMaterialTable.$inferSelect;
type MethodOperation = typeof itemMethodOperationTable.$inferSelect;
type MethodLine = typeof itemMethodLineTable.$inferSelect;

const same = (a: string, b: string) => compareDecimal(a, b) === 0;

/** What an operation of the method should say, from the order's operation. */
export function operationPatch(
  method: Pick<
    MethodOperation,
    | "name"
    | "type"
    | "processId"
    | "workCenterId"
    | "workCenterText"
    | "setupMinutes"
    | "runMinutes"
    | "instruction"
    | "inspectionChecklistId"
    | "skillId"
  >,
  work: Pick<
    WorkOperation,
    | "name"
    | "type"
    | "processId"
    | "workCenterId"
    | "workCenterText"
    | "setupMinutes"
    | "runMinutes"
    | "instruction"
    | "inspectionChecklistId"
    | "skillId"
  >,
): Partial<OperationInput> {
  const patch: Partial<OperationInput> = {};
  if (work.name !== method.name) patch.name = work.name;
  if (work.type !== method.type) patch.type = work.type;
  if (work.processId !== method.processId) patch.processId = work.processId;
  if (work.workCenterId !== method.workCenterId) {
    patch.workCenterId = work.workCenterId;
  }
  if (work.workCenterText !== method.workCenterText) {
    patch.workCenterText = work.workCenterText;
  }
  if (!same(work.setupMinutes, method.setupMinutes)) {
    patch.setupMinutes = work.setupMinutes;
  }
  if (!same(work.runMinutes, method.runMinutes)) {
    patch.runMinutes = work.runMinutes;
  }
  if ((work.instruction ?? null) !== (method.instruction ?? null)) {
    patch.instruction = work.instruction;
  }
  if (work.inspectionChecklistId !== method.inspectionChecklistId) {
    patch.inspectionChecklistId = work.inspectionChecklistId;
  }
  if (work.skillId !== method.skillId) patch.skillId = work.skillId;
  return patch;
}

/**
 * Pairs the order's materials with the method's direct lines, by item, in
 * order. Kits were opened up on the order, so their parts have no line of
 * their own: those stay inside the kit and are left out.
 */
export function pairMaterials(
  lines: readonly Pick<MethodLine, "id" | "componentItemId" | "lineType">[],
  materials: readonly Pick<WorkMaterial, "id" | "itemId">[],
  kitParts: ReadonlySet<string>,
) {
  const open = lines.filter((line) => line.lineType !== "kit");
  const pairs: { lineId: string; materialId: string }[] = [];
  const added: string[] = [];
  const taken = new Set<string>();
  for (const material of materials) {
    const line = open.find(
      (entry) =>
        !taken.has(entry.id) && entry.componentItemId === material.itemId,
    );
    if (line) {
      taken.add(line.id);
      pairs.push({ lineId: line.id, materialId: material.id });
    } else if (!kitParts.has(material.itemId)) {
      added.push(material.id);
    }
  }
  const removed = open
    .filter((line) => !taken.has(line.id))
    .map((line) => line.id);
  return { pairs, added, removed };
}

/** The quantity in the line's own unit, from a quantity per piece. */
export function lineQuantity(
  quantityPer: string,
  conversionFactor: string | null,
) {
  return conversionFactor
    ? divideDecimal(quantityPer, conversionFactor)
    : quantityPer;
}

async function kitPartsOf(lines: readonly MethodLine[]) {
  const kits = lines.flatMap((line) =>
    line.lineType === "kit" && line.componentMethodId
      ? [line.componentMethodId]
      : [],
  );
  if (kits.length === 0) return new Set<string>();
  const parts = await db
    .select({ itemId: itemMethodLineTable.componentItemId })
    .from(itemMethodLineTable)
    .where(inArray(itemMethodLineTable.methodId, kits));
  return new Set(parts.map((part) => part.itemId));
}

/** Writes the order's operations and materials to a new draft method. */
export async function saveOrderMethod(call: Call): Promise<SavedMethod> {
  const order = await loadWorkOrder(db, call.workspaceId, call.orderId);
  const [operations, materials, item] = await Promise.all([
    db
      .select()
      .from(workOrderOperationTable)
      .where(
        and(
          eq(workOrderOperationTable.workOrderId, order.id),
          // Rework added on the order belongs to that order only.
          isNull(workOrderOperationTable.reworkOfId),
        ),
      )
      .orderBy(
        asc(workOrderOperationTable.position),
        asc(workOrderOperationTable.id),
      ),
    db
      .select()
      .from(workOrderMaterialTable)
      .where(eq(workOrderMaterialTable.workOrderId, order.id))
      .orderBy(
        asc(workOrderMaterialTable.position),
        asc(workOrderMaterialTable.id),
      ),
    db
      .select({ name: itemTable.name })
      .from(itemTable)
      .where(eq(itemTable.id, order.itemId))
      .limit(1),
  ]);
  const [source] = order.methodId
    ? await db
        .select({ id: itemMethodTable.id, itemId: itemMethodTable.itemId })
        .from(itemMethodTable)
        .where(eq(itemMethodTable.id, order.methodId))
        .limit(1)
    : [];
  const from = source?.itemId === order.itemId ? source.id : null;

  const actor = { actorId: call.userId };
  const asked = { acknowledgedWarnings: call.acknowledgedWarnings };
  const draft = await createMethod({
    itemId: order.itemId,
    actorId: call.userId,
    fromMethodId: from,
    note: `From work order ${order.number}`,
  });
  try {
    const counts = {
      operations: { added: 0, changed: 0, removed: 0 },
      lines: { added: 0, changed: 0, removed: 0 },
    };
    const [sourceOperations, draftOperations] = await Promise.all([
      from
        ? db
            .select({
              id: itemMethodOperationTable.id,
              lineageId: itemMethodOperationTable.lineageId,
            })
            .from(itemMethodOperationTable)
            .where(eq(itemMethodOperationTable.methodId, from))
        : Promise.resolve([]),
      db
        .select()
        .from(itemMethodOperationTable)
        .where(eq(itemMethodOperationTable.methodId, draft.id)),
    ]);
    // A copied operation keeps its source's lineage.
    const lineageOf = new Map(
      sourceOperations.map((row) => [row.id, row.lineageId]),
    );
    const draftOf = (methodOperationId: string | null) => {
      const lineage = methodOperationId
        ? lineageOf.get(methodOperationId)
        : undefined;
      return lineage
        ? draftOperations.find((row) => row.lineageId === lineage)
        : undefined;
    };
    // The order's operation → the draft's operation, for materials.
    const operationFor = new Map<string, string>();
    const kept = new Set<string>();
    // Without a routing the order got one operation named after the item;
    // it is not a step of the method.
    const placeholder =
      draftOperations.length === 0 &&
      operations.length === 1 &&
      !operations[0]?.methodOperationId &&
      operations[0]?.name === item[0]?.name &&
      compareDecimal(operations[0]?.setupMinutes ?? "0", "0") === 0 &&
      compareDecimal(operations[0]?.runMinutes ?? "0", "0") === 0;
    for (const work of placeholder ? [] : operations) {
      const match = draftOf(work.methodOperationId);
      if (match) {
        kept.add(match.id);
        operationFor.set(work.id, match.id);
        const patch = operationPatch(match, work);
        if (Object.keys(patch).length > 0) {
          await updateOperation({
            operationId: match.id,
            ...actor,
            ...asked,
            patch,
            hiddenProjectIds: call.hiddenProjectIds,
          });
          counts.operations.changed += 1;
        }
        continue;
      }
      const added = await addOperation({
        methodId: draft.id,
        ...actor,
        ...asked,
        hiddenProjectIds: call.hiddenProjectIds,
        operation: {
          name: work.name,
          type: work.type,
          processId: work.processId,
          workCenterId: work.workCenterId,
          workCenterText: work.workCenterText,
          setupMinutes: work.setupMinutes,
          runMinutes: work.runMinutes,
          instruction: work.instruction,
          inspectionChecklistId: work.inspectionChecklistId,
          skillId: work.skillId,
        },
      });
      operationFor.set(work.id, added.id);
      counts.operations.added += 1;
    }
    for (const row of draftOperations) {
      if (kept.has(row.id)) continue;
      await deleteOperation({ operationId: row.id, ...actor, ...asked });
      counts.operations.removed += 1;
    }
    const operationOrder = [
      ...new Set(
        (placeholder ? [] : operations).flatMap(
          (work) => operationFor.get(work.id) ?? [],
        ),
      ),
    ];
    if (operationOrder.length > 1) {
      await reorderOperations({
        methodId: draft.id,
        ...actor,
        ...asked,
        ids: operationOrder,
      });
    }

    const draftLines = await db
      .select()
      .from(itemMethodLineTable)
      .where(eq(itemMethodLineTable.methodId, draft.id))
      .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));
    const { pairs, added, removed } = pairMaterials(
      draftLines,
      materials,
      await kitPartsOf(draftLines),
    );
    const materialById = new Map(materials.map((row) => [row.id, row]));
    const lineById = new Map(draftLines.map((row) => [row.id, row]));
    const operationOf = (material: WorkMaterial) =>
      material.operationId
        ? (operationFor.get(material.operationId) ?? null)
        : null;
    for (const { lineId, materialId } of pairs) {
      const line = lineById.get(lineId);
      const material = materialById.get(materialId);
      if (!line || !material) continue;
      const quantity = lineQuantity(
        material.quantityPer,
        line.conversionFactor === null ? null : String(line.conversionFactor),
      );
      const patch = {
        ...(same(quantity, line.quantity) ? {} : { quantity }),
        ...(same(material.scrapPercent, line.scrapPercent)
          ? {}
          : { scrapPercent: material.scrapPercent }),
        ...(material.consume === line.consume
          ? {}
          : { consume: material.consume }),
        ...((material.note ?? null) === (line.note ?? null)
          ? {}
          : { note: material.note }),
        ...(operationOf(material) === line.operationId
          ? {}
          : { operationId: operationOf(material) }),
      };
      if (Object.keys(patch).length > 0) {
        await updateLine({ lineId, ...actor, ...asked, patch });
        counts.lines.changed += 1;
      }
    }
    for (const lineId of removed) {
      await deleteLine({ lineId, ...actor, ...asked });
      counts.lines.removed += 1;
    }
    const newLines = new Map<string, string>();
    for (const materialId of added) {
      const material = materialById.get(materialId);
      if (!material) continue;
      const line = await addLine({
        methodId: draft.id,
        ...actor,
        ...asked,
        line: {
          componentItemId: material.itemId,
          quantity: material.quantityPer,
          scrapPercent: material.scrapPercent,
          consume: material.consume,
          note: material.note,
          operationId: operationOf(material),
        },
      });
      newLines.set(materialId, line.id);
      counts.lines.added += 1;
    }
    // The lines in the order's order; kits keep their place at the end.
    const paired = new Map(pairs.map((pair) => [pair.materialId, pair.lineId]));
    const ordered = materials.flatMap(
      (material) => paired.get(material.id) ?? newLines.get(material.id) ?? [],
    );
    const rest = draftLines
      .filter((line) => line.lineType === "kit")
      .map((line) => line.id);
    if (ordered.length + rest.length > 1) {
      await reorderLines({
        methodId: draft.id,
        ...actor,
        ...asked,
        ids: [...ordered, ...rest],
      });
    }

    await db.transaction((tx) =>
      orderHistory({ tx }, order, call.userId, "method_saved_to_item", {
        version: draft.version,
      }),
    );
    return { methodId: draft.id, version: draft.version, ...counts };
  } catch (error) {
    await deleteMethod({ methodId: draft.id, ...actor }).catch(() => {});
    throw error;
  }
}
