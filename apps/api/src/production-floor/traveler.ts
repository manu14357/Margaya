import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  itemTable,
  lotTable,
  productionReasonTable,
  projectTable,
  taskTable,
  unitTable,
  workOrderQuantityTable,
  workOrderStepRecordTable,
  workOrderStepTable,
  workOrderTable,
  workOrderUnitTable,
} from "../database/schema";
import { isInventoryAppOn } from "../inventory/platform";
import { walkLots } from "../lot-trace/walk";
import { type FloorReader, visibleOrder } from "./cards";
import { namesOf, shortOperations } from "./detail";

// The page a label on a part opens: where the unit has been and where it
// goes next. Scanning only opens it; nothing is written until a tap.

export const UNIT_NOT_FOUND =
  "No work order makes this lot or serial number, or it is in a project you can't see";
const MAX_HISTORY = 500;

async function loadUnit(reader: FloorReader, lotId: string) {
  const [row] = await db
    .select({
      unit: workOrderUnitTable,
      lot: {
        id: lotTable.id,
        number: lotTable.number,
        kind: lotTable.kind,
        status: lotTable.status,
      },
      order: workOrderTable,
      item: {
        id: itemTable.id,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        unit: unitTable.code,
      },
    })
    .from(workOrderUnitTable)
    .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderUnitTable.workOrderId),
    )
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(and(eq(workOrderUnitTable.lotId, lotId), visibleOrder(reader)))
    .limit(1);
  if (!row) throw new HTTPException(404, { message: UNIT_NOT_FOUND });
  return row;
}

const reportsOfUnit = (lotId: string) =>
  db
    .select({
      id: workOrderQuantityTable.id,
      operationId: workOrderQuantityTable.operationId,
      kind: workOrderQuantityTable.kind,
      quantity: workOrderQuantityTable.quantity,
      reason: productionReasonTable.name,
      note: workOrderQuantityTable.note,
      by: workOrderQuantityTable.recordedBy,
      at: workOrderQuantityTable.recordedAt,
    })
    .from(workOrderQuantityTable)
    .leftJoin(
      productionReasonTable,
      eq(productionReasonTable.id, workOrderQuantityTable.reasonId),
    )
    .where(eq(workOrderQuantityTable.lotId, lotId))
    .orderBy(asc(workOrderQuantityTable.recordedAt))
    .limit(MAX_HISTORY);

const answersOfUnit = (lotId: string) =>
  db
    .select({
      id: workOrderStepRecordTable.id,
      operationId: workOrderStepTable.operationId,
      label: workOrderStepTable.label,
      answer: workOrderStepRecordTable.answer,
      passed: workOrderStepRecordTable.passed,
      note: workOrderStepRecordTable.note,
      by: workOrderStepRecordTable.recordedBy,
      at: workOrderStepRecordTable.recordedAt,
    })
    .from(workOrderStepRecordTable)
    .innerJoin(
      workOrderStepTable,
      eq(workOrderStepTable.id, workOrderStepRecordTable.stepId),
    )
    .where(eq(workOrderStepRecordTable.lotId, lotId))
    .orderBy(asc(workOrderStepRecordTable.recordedAt))
    .limit(MAX_HISTORY);

/** The lots that went into the unit, one step back. */
async function partsOf(workspaceId: string, lotId: string) {
  const { links } = await walkLots(db, {
    workspaceId,
    lotIds: [lotId],
    direction: "up",
    limits: { depth: 1, lots: 200 },
  });
  const used = new Map<string, string>();
  for (const link of links) {
    const from =
      link.kind === "issued"
        ? link.lotId
        : "fromLotId" in link && link.toLotId === lotId
          ? link.fromLotId
          : null;
    if (from) used.set(from, addDecimal(used.get(from) ?? "0", link.quantity));
  }
  if (used.size === 0) return [];
  const lots = await db
    .select({
      id: lotTable.id,
      number: lotTable.number,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
    })
    .from(lotTable)
    .innerJoin(itemTable, eq(itemTable.id, lotTable.itemId))
    .where(
      and(
        eq(lotTable.workspaceId, workspaceId),
        inArray(lotTable.id, [...used.keys()]),
      ),
    )
    .orderBy(asc(itemTable.number), asc(lotTable.number));
  return lots.map((lot) => ({
    lotId: lot.id,
    number: lot.number,
    item: { number: lot.itemNumber, name: lot.itemName },
    quantity: roundDecimal(used.get(lot.id) ?? "0"),
  }));
}

const MAX_BUILT_INTO = 10;

/**
 * The units this one went into, one step forward: a unit built into another
 * names it, else the units of the orders it was issued to. Only units of
 * orders the reader may see, so each opens its own traveler.
 */
async function builtIntoOf(reader: FloorReader, lotId: string) {
  const { links } = await walkLots(db, {
    workspaceId: reader.workspaceId,
    lotIds: [lotId],
    direction: "down",
    limits: { depth: 1, lots: 200 },
  });
  const named = links.flatMap((link) =>
    "fromLotId" in link && link.kind === "consumed" && link.fromLotId === lotId
      ? [link.toLotId]
      : [],
  );
  const made = links.flatMap((link) =>
    link.kind === "made" ? [link.lotId] : [],
  );
  const reached = [...new Set(named.length > 0 ? named : made)].filter(
    (id) => id !== lotId,
  );
  if (reached.length === 0) return [];
  const rows = await db
    .select({
      lotId: lotTable.id,
      number: lotTable.number,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
    })
    .from(workOrderUnitTable)
    .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
    .innerJoin(
      workOrderTable,
      eq(workOrderTable.id, workOrderUnitTable.workOrderId),
    )
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(inArray(workOrderUnitTable.lotId, reached), visibleOrder(reader)),
    )
    .orderBy(asc(lotTable.number))
    .limit(MAX_BUILT_INTO);
  return rows.map((row) => ({
    lotId: row.lotId,
    number: row.number,
    item: { number: row.itemNumber, name: row.itemName },
  }));
}

export async function unitTraveler(reader: FloorReader, lotId: string) {
  const { unit, lot, order, item } = await loadUnit(reader, lotId);
  const [around, reports, answers, parts, builtInto, units] = await Promise.all(
    [
      shortOperations(order.id),
      reportsOfUnit(lotId),
      answersOfUnit(lotId),
      partsOf(reader.workspaceId, lotId),
      builtIntoOf(reader, lotId),
      db.$count(
        workOrderUnitTable,
        eq(workOrderUnitTable.workOrderId, order.id),
      ),
    ],
  );
  const person = await namesOf([
    ...reports.map(({ by }) => by),
    ...answers.map(({ by }) => by),
  ]);
  const names = new Map(around.operations.map((one) => [one.id, one.name]));
  const operations = around.operations
    .filter(({ status }) => status !== "cancelled")
    .map((operation) => {
      const here = reports.filter((row) => row.operationId === operation.id);
      const total = (kind: "good" | "scrap" | "rework") =>
        here
          .filter((row) => row.kind === kind)
          .reduce((sum, row) => addDecimal(sum, row.quantity), "0");
      const good = total("good");
      const done =
        compareDecimal(good, "0") > 0
          ? here.filter((row) => row.kind === "good").at(-1)
          : undefined;
      return {
        ...around.short(operation),
        rework: operation.reworkOfId !== null,
        good: roundDecimal(good),
        scrapped: roundDecimal(total("scrap")),
        reworked: roundDecimal(total("rework")),
        doneAt: done?.at ?? null,
        doneBy: person(done?.by ?? null),
      };
    });
  const next =
    unit.status === "scrapped" || unit.status === "completed"
      ? undefined
      : operations.find(
          (one) => one.status !== "done" && compareDecimal(one.good, "0") <= 0,
        );
  const history = [
    ...reports.map((row) => ({
      id: row.id,
      type: "report" as const,
      operation: names.get(row.operationId) ?? "",
      kind: row.kind,
      quantity: roundDecimal(row.quantity),
      reason: row.reason,
      step: null,
      value: null,
      passed: null,
      note: row.note,
      by: person(row.by),
      at: row.at,
    })),
    ...answers.map((row) => ({
      id: row.id,
      type: "step" as const,
      operation: names.get(row.operationId) ?? "",
      kind: null,
      quantity: null,
      reason: null,
      step: row.label,
      value: row.answer.value ?? null,
      passed: row.passed,
      note: row.note,
      by: person(row.by),
      at: row.at,
    })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  return {
    lot: {
      ...lot,
      quantity: lot.kind === "serial" ? "1" : roundDecimal(order.quantity),
    },
    unitStatus: unit.status,
    position: unit.position + 1,
    unitCount: units,
    order: {
      id: order.id,
      number: order.number,
      status: order.status,
      dueDate: order.dueDate,
      customerName: order.customerName,
    },
    item,
    operations,
    nextOperationId: next?.id ?? null,
    history,
    parts,
    builtInto,
  };
}

/**
 * Whether the unit is in stock, for the people who may change that from the
 * floor (stock:adjust, at their own computer). Null for everyone else: for a
 * serial unit it is its quantity, which a blind count keeps from counters.
 * The place is where to take it from, when it is all in one place.
 */
export async function unitStock(
  workspaceId: string,
  lotId: string,
  mayAdjust: boolean,
): Promise<{
  inStock: boolean | null;
  stockPlace: { siteId: string; binId: string | null } | null;
}> {
  if (!mayAdjust || !(await isInventoryAppOn(workspaceId))) {
    return { inStock: null, stockPlace: null };
  }
  const places = await db
    .select({
      siteId: inventoryBalanceTable.siteId,
      binId: inventoryBalanceTable.binId,
    })
    .from(inventoryBalanceTable)
    .where(
      and(
        eq(inventoryBalanceTable.lotId, lotId),
        gt(inventoryBalanceTable.onHand, "0"),
      ),
    )
    .limit(2);
  return {
    inStock: places.length > 0,
    stockPlace: places.length === 1 ? (places[0] ?? null) : null,
  };
}
