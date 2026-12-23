import { addDecimal, multiplyDecimal } from "@margaya/apps";
import { createId } from "@paralleldrive/cuid2";
import { and, asc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { copyFormulaOutputs } from "../configurator/process";
import {
  itemMethodLineTable,
  itemMethodOperationTable,
  itemMethodTable,
  itemOperationParameterTable,
  itemOperationStepTable,
  itemOperationToolTable,
  itemTable,
  unitTable,
  workOrderDependencyTable,
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderStepTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { quantityPer } from "../item-method/explode";
import type { Transaction } from "../utils/posting";
import { publishedVersions } from "../work-instruction/service";
import { combineScrap, materialFor, plannedPieces } from "./quantities";
import { routingDependencies } from "./status";

// The method of an item copied onto a work order: its routing as operations,
// its parts list as materials. The copy stands on its own: a newer version
// of the item's method never reaches it.

/** How deep kits inside kits are followed. */
const MAX_KIT_DEPTH = 20;
const MAX_MATERIALS = 2000;

type MethodLine = {
  itemId: string;
  quantityPer: string;
  scrapPercent: string;
  consume: "manual" | "backflush";
  methodOperationId: string | null;
  note: string | null;
  unitDecimals: number;
  kitMethodId: string | null;
};

async function methodLines(
  executor: Executor,
  methodIds: readonly string[],
): Promise<(MethodLine & { methodId: string })[]> {
  const rows = await executor
    .select({
      methodId: itemMethodLineTable.methodId,
      itemId: itemMethodLineTable.componentItemId,
      quantity: itemMethodLineTable.quantity,
      conversionFactor: itemMethodLineTable.conversionFactor,
      scrapPercent: itemMethodLineTable.scrapPercent,
      consume: itemMethodLineTable.consume,
      lineType: itemMethodLineTable.lineType,
      componentMethodId: itemMethodLineTable.componentMethodId,
      methodOperationId: itemMethodLineTable.operationId,
      note: itemMethodLineTable.note,
      unitDecimals: unitTable.decimals,
    })
    .from(itemMethodLineTable)
    .innerJoin(itemTable, eq(itemTable.id, itemMethodLineTable.componentItemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(inArray(itemMethodLineTable.methodId, [...methodIds]))
    .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));
  return rows.map(
    ({ quantity, conversionFactor, lineType, componentMethodId, ...row }) => ({
      ...row,
      quantityPer: quantityPer({ quantity, conversionFactor }),
      kitMethodId: lineType === "kit" ? componentMethodId : null,
    }),
  );
}

/** The parts list; a kit is replaced by its own parts, at every level. */
async function materialLines(
  executor: Executor,
  methodId: string,
): Promise<MethodLine[]> {
  let lines: MethodLine[] = await methodLines(executor, [methodId]);
  for (let depth = 0; depth < MAX_KIT_DEPTH; depth += 1) {
    const kits = lines.flatMap((line) => line.kitMethodId ?? []);
    if (kits.length === 0) return lines;
    const parts = await methodLines(executor, [...new Set(kits)]);
    const next: MethodLine[] = [];
    for (const line of lines) {
      const inside = parts.filter((part) => part.methodId === line.kitMethodId);
      // A kit with nothing in it is taken from stock as it is.
      if (inside.length === 0) {
        next.push({ ...line, kitMethodId: null });
        continue;
      }
      for (const { methodId: _, ...part } of inside) {
        next.push({
          ...part,
          quantityPer: multiplyDecimal(line.quantityPer, part.quantityPer),
          scrapPercent: combineScrap(line.scrapPercent, part.scrapPercent),
          consume: line.consume === "backflush" ? "backflush" : part.consume,
          methodOperationId: line.methodOperationId,
          note: part.note ?? line.note,
        });
      }
    }
    if (next.length > MAX_MATERIALS) break;
    lines = next;
  }
  throw new HTTPException(422, {
    message: "The kits in this parts list go too deep to copy",
  });
}

/** The active version of the item's method, or null. */
export async function activeMethod(
  executor: Executor,
  itemId: string,
): Promise<{ id: string; version: number } | null> {
  const [row] = await executor
    .select({ id: itemMethodTable.id, version: itemMethodTable.version })
    .from(itemMethodTable)
    .where(
      and(
        eq(itemMethodTable.itemId, itemId),
        eq(itemMethodTable.status, "active"),
      ),
    )
    .limit(1);
  return row ?? null;
}

function byOperation<T extends { operationId: string }>(rows: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    groups.set(row.operationId, [...(groups.get(row.operationId) ?? []), row]);
  }
  return groups;
}

/**
 * Writes the operations and materials of `methodId` onto an order that has
 * none. Without a routing the order gets one operation named after the item,
 * so that pieces can always be reported.
 */
export async function copyMethodOnto(
  tx: Transaction,
  input: {
    workspaceId: string;
    workOrderId: string;
    quantity: string;
    scrapAllowance: string;
    itemName: string;
    methodId: string | null;
  },
): Promise<void> {
  const { workspaceId, workOrderId, methodId } = input;
  const pieces = plannedPieces(input);
  const routing = methodId
    ? await tx
        .select()
        .from(itemMethodOperationTable)
        .where(eq(itemMethodOperationTable.methodId, methodId))
        .orderBy(
          asc(itemMethodOperationTable.position),
          asc(itemMethodOperationTable.id),
        )
    : [];

  if (routing.length === 0) {
    await tx.insert(workOrderOperationTable).values({
      workspaceId,
      workOrderId,
      name: input.itemName.slice(0, 200),
      targetQuantity: pieces,
    });
  }

  const ids = new Map(routing.map((row) => [row.id, createId()]));
  if (routing.length > 0) {
    const from = [...ids.keys()];
    const steps = await tx
      .select()
      .from(itemOperationStepTable)
      .where(inArray(itemOperationStepTable.operationId, from))
      .orderBy(
        asc(itemOperationStepTable.position),
        asc(itemOperationStepTable.id),
      );
    const tools = byOperation(
      await tx
        .select({
          operationId: itemOperationToolTable.operationId,
          itemId: itemTable.id,
          number: itemTable.number,
          name: itemTable.name,
          quantity: itemOperationToolTable.quantity,
          note: itemOperationToolTable.note,
        })
        .from(itemOperationToolTable)
        .innerJoin(
          itemTable,
          eq(itemTable.id, itemOperationToolTable.toolItemId),
        )
        .where(inArray(itemOperationToolTable.operationId, from))
        .orderBy(
          asc(itemOperationToolTable.position),
          asc(itemOperationToolTable.id),
        ),
    );
    const parameters = byOperation(
      await tx
        .select({
          operationId: itemOperationParameterTable.operationId,
          key: itemOperationParameterTable.key,
          value: itemOperationParameterTable.value,
          unit: itemOperationParameterTable.unit,
        })
        .from(itemOperationParameterTable)
        .where(inArray(itemOperationParameterTable.operationId, from))
        .orderBy(
          asc(itemOperationParameterTable.position),
          asc(itemOperationParameterTable.id),
        ),
    );
    const versions = await publishedVersions(tx, workspaceId, [
      ...new Set(routing.flatMap((row) => row.workInstructionId ?? [])),
    ]);
    await tx.insert(workOrderOperationTable).values(
      routing.map((row, position) => ({
        id: ids.get(row.id),
        workspaceId,
        workOrderId,
        position,
        name: row.name,
        type: row.type,
        processId: row.processId,
        workCenterId: row.workCenterId,
        workCenterText: row.workCenterText,
        setupMinutes: row.setupMinutes,
        runMinutes: row.runMinutes,
        targetQuantity: pieces,
        instruction: row.instruction,
        tools: (tools.get(row.id) ?? []).map(
          ({ operationId: _, quantity, ...tool }) => ({
            ...tool,
            quantity: addDecimal(quantity, "0"),
          }),
        ),
        parameters: (parameters.get(row.id) ?? []).map(
          ({ operationId: _, ...parameter }) => parameter,
        ),
        inspectionChecklistId: row.inspectionChecklistId,
        instructionVersionId: row.workInstructionId
          ? (versions.get(row.workInstructionId)?.versionId ?? null)
          : null,
        instructionRequired:
          row.workInstructionId !== null && row.workInstructionRequired,
        skillId: row.skillId,
        methodOperationId: row.id,
      })),
    );
    const links = routingDependencies(
      routing.map((row) => ({
        id: ids.get(row.id) as string,
        parallel: row.parallel,
      })),
    );
    if (links.length > 0) {
      await tx
        .insert(workOrderDependencyTable)
        .values(links.map((link) => ({ ...link, workspaceId })));
    }
    if (steps.length > 0) {
      await tx.insert(workOrderStepTable).values(
        steps.map((step) => ({
          workspaceId,
          operationId: ids.get(step.operationId) as string,
          position: step.position,
          kind: step.kind,
          label: step.label,
          help: step.help,
          required: step.required,
          min: step.min,
          max: step.max,
          unit: step.unit,
          options: step.options,
        })),
      );
    }
  }

  const materials = methodId ? await materialLines(tx, methodId) : [];
  if (materials.length > 0) {
    await tx.insert(workOrderMaterialTable).values(
      materials.map((line, position) => ({
        workspaceId,
        workOrderId,
        position,
        operationId: line.methodOperationId
          ? (ids.get(line.methodOperationId) ?? null)
          : null,
        itemId: line.itemId,
        quantityPer: line.quantityPer,
        scrapPercent: line.scrapPercent,
        requiredQuantity: materialFor(line, pieces, line.unitDecimals),
        consume: line.consume,
        note: line.note,
      })),
    );
  }
  await copyFormulaOutputs(tx, input);
}
