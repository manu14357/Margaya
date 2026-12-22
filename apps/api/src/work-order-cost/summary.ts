import { addDecimal, compareDecimal, divideDecimal } from "@margaya/apps";
import { and, asc, desc, eq, isNotNull, ne, notExists, sql } from "drizzle-orm";
import { getCostingSettings } from "../costing/settings";
import db from "../database";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  itemTable,
  timeEntryTable,
  unitTable,
  userTable,
  workOrderCostTable,
  workOrderEstimateTable,
  workOrderMaterialTable,
  workOrderOperationTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { correctedSeconds, notCorrection } from "../time-entry/corrections";
import type { WorkOrderRow } from "../work-order/service";
import { AMOUNT_SCALE, isZero, minDecimal, negate } from "./amounts";
import { orderCurrency, timePricing } from "./rates";
import { isStanding } from "./rows";

// An order's costs, for people with cost:read: what it should cost and what
// it did, per operation and material. Every figure is a sum over the ledger,
// so corrections net out; nothing is priced while reading.

const cost = workOrderCostTable;
const total = sql<string>`trim_scale(coalesce(sum(${cost.amount}), 0))::text`;
const pieces = sql<string>`trim_scale(coalesce(sum(${cost.quantity}), 0))::text`;

const sum = (values: readonly (string | null | undefined)[]) =>
  values.reduce<string>(
    (all, value) => addDecimal(all, value ?? "0", AMOUNT_SCALE),
    "0",
  );

/**
 * Issued lines with no cost of their own. Material that went back since is
 * left out: `quantity` is what of the line can still be charged.
 */
export async function unpricedMaterial(
  executor: Executor,
  order: Pick<WorkOrderRow, "id" | "workspaceId">,
) {
  const line = inventoryDocumentLineTable;
  const effective = sql<string>`trim_scale(coalesce(${line.correctedQuantity}, ${line.quantity}))::text`;
  const lines = await executor
    .select({
      documentLineId: line.id,
      itemId: itemTable.id,
      operationId: workOrderMaterialTable.operationId,
      postingDate: inventoryDocumentTable.postingDate,
      quantity: effective,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      unit: unitTable.code,
    })
    .from(inventoryDocumentTable)
    .innerJoin(line, eq(line.documentId, inventoryDocumentTable.id))
    .innerJoin(itemTable, eq(itemTable.id, line.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .leftJoin(
      workOrderMaterialTable,
      eq(workOrderMaterialTable.id, line.sourceLineId),
    )
    .where(
      and(
        eq(inventoryDocumentTable.workspaceId, order.workspaceId),
        eq(inventoryDocumentTable.sourceType, "work_order"),
        eq(inventoryDocumentTable.sourceId, order.id),
        eq(inventoryDocumentTable.kind, "issue"),
        eq(inventoryDocumentTable.status, "posted"),
        sql`${line.direction} is distinct from 'in'`,
        sql`coalesce(${line.correctedQuantity}, ${line.quantity}) > 0`,
        notExists(
          executor
            .select({ id: cost.id })
            .from(cost)
            .where(
              and(
                eq(cost.sourceType, "document_line"),
                eq(cost.sourceId, line.id),
                isStanding(executor),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(inventoryDocumentTable.createdAt), asc(line.position));
  if (lines.length === 0) return [];
  // One after the other: the executor can be a transaction.
  const issued = await executor
    .select({
      itemId: workOrderMaterialTable.itemId,
      quantity: sql<string>`sum(${workOrderMaterialTable.issuedQuantity})`,
    })
    .from(workOrderMaterialTable)
    .where(eq(workOrderMaterialTable.workOrderId, order.id))
    .groupBy(workOrderMaterialTable.itemId);
  const charged = await executor
    .select({ itemId: cost.itemId, quantity: pieces })
    .from(cost)
    .where(and(eq(cost.workOrderId, order.id), eq(cost.kind, "material")))
    .groupBy(cost.itemId);
  const left = new Map(issued.map((row) => [row.itemId, row.quantity]));
  for (const { itemId, quantity } of charged) {
    if (itemId) {
      left.set(itemId, addDecimal(left.get(itemId) ?? "0", negate(quantity)));
    }
  }
  return lines.flatMap((row) => {
    const rest = left.get(row.itemId) ?? "0";
    if (compareDecimal(rest, "0") <= 0) return [];
    const quantity = minDecimal(row.quantity, rest);
    left.set(row.itemId, addDecimal(rest, negate(quantity)));
    return [{ ...row, quantity }];
  });
}

/** Stopped time on the order's operations with no labour or machine cost. */
export async function unpricedTime(executor: Executor, orderId: string) {
  return executor
    .select({
      id: timeEntryTable.id,
      operationId: timeEntryTable.operationId,
      seconds: correctedSeconds,
    })
    .from(timeEntryTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, timeEntryTable.operationId),
    )
    .where(
      and(
        eq(workOrderOperationTable.workOrderId, orderId),
        isNotNull(timeEntryTable.endTime),
        notCorrection,
        sql`${correctedSeconds} > 0`,
        notExists(
          executor
            .select({ id: cost.id })
            .from(cost)
            .where(
              and(
                eq(cost.sourceType, "time_entry"),
                eq(cost.sourceId, timeEntryTable.id),
                ne(cost.kind, "overhead"),
                isStanding(executor),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(timeEntryTable.startTime), asc(timeEntryTable.id));
}

export async function orderCostSummary(order: WorkOrderRow) {
  const currency = await orderCurrency(db, order);
  const [
    pricing,
    costing,
    byKind,
    byOperation,
    byItem,
    [estimate],
    operations,
    materials,
    worked,
    manual,
    waitingTime,
    waitingMaterial,
  ] = await Promise.all([
    timePricing(db, order.workspaceId, currency),
    getCostingSettings(order.workspaceId),
    db
      .select({ kind: cost.kind, amount: total })
      .from(cost)
      .where(eq(cost.workOrderId, order.id))
      .groupBy(cost.kind),
    db
      .select({
        operationId: cost.operationId,
        kind: cost.kind,
        amount: total,
      })
      .from(cost)
      .where(and(eq(cost.workOrderId, order.id), isNotNull(cost.operationId)))
      .groupBy(cost.operationId, cost.kind),
    db
      .select({
        itemId: cost.itemId,
        amount: total,
      })
      .from(cost)
      .where(and(eq(cost.workOrderId, order.id), eq(cost.kind, "material")))
      .groupBy(cost.itemId),
    db
      .select()
      .from(workOrderEstimateTable)
      .where(eq(workOrderEstimateTable.workOrderId, order.id))
      .limit(1),
    db
      .select({
        id: workOrderOperationTable.id,
        name: workOrderOperationTable.name,
        status: workOrderOperationTable.status,
      })
      .from(workOrderOperationTable)
      .where(eq(workOrderOperationTable.workOrderId, order.id))
      .orderBy(
        asc(workOrderOperationTable.position),
        asc(workOrderOperationTable.id),
      ),
    db
      .select({
        id: workOrderMaterialTable.id,
        itemId: workOrderMaterialTable.itemId,
        number: itemTable.number,
        revision: itemTable.revision,
        name: itemTable.name,
        unit: unitTable.code,
        issued: workOrderMaterialTable.issuedQuantity,
      })
      .from(workOrderMaterialTable)
      .innerJoin(itemTable, eq(itemTable.id, workOrderMaterialTable.itemId))
      .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
      .where(eq(workOrderMaterialTable.workOrderId, order.id))
      .orderBy(
        asc(workOrderMaterialTable.position),
        asc(workOrderMaterialTable.id),
      ),
    db
      .select({
        operationId: timeEntryTable.operationId,
        labour: sql<number>`coalesce(sum(${timeEntryTable.duration}) filter (where ${timeEntryTable.workKind} is distinct from 'machine'), 0)::float8`,
        machine: sql<number>`coalesce(sum(${timeEntryTable.duration}) filter (where ${timeEntryTable.workKind} = 'machine'), 0)::float8`,
      })
      .from(timeEntryTable)
      .innerJoin(
        workOrderOperationTable,
        eq(workOrderOperationTable.id, timeEntryTable.operationId),
      )
      .where(
        and(
          eq(workOrderOperationTable.workOrderId, order.id),
          isNotNull(timeEntryTable.endTime),
        ),
      )
      .groupBy(timeEntryTable.operationId),
    db
      .select({
        // Its source: the row's own id changes when it is corrected.
        id: sql<string>`${cost.sourceId}`,
        entryDate: cost.entryDate,
        amount: sql<string>`trim_scale(${cost.amount})::text`,
        note: cost.note,
        createdByName: userTable.name,
        createdAt: cost.createdAt,
      })
      .from(cost)
      .leftJoin(userTable, eq(userTable.id, cost.createdBy))
      .where(
        and(
          eq(cost.workOrderId, order.id),
          eq(cost.sourceType, "manual"),
          isStanding(db),
        ),
      )
      .orderBy(desc(cost.entryDate), desc(cost.createdAt)),
    unpricedTime(db, order.id),
    unpricedMaterial(db, order),
  ]);

  const of = (...kinds: string[]) =>
    sum(byKind.filter((row) => kinds.includes(row.kind)).map((r) => r.amount));
  const charged = of(
    "labour",
    "machine",
    "overhead",
    "material",
    "other",
    "outside",
  );
  const good = order.completedQuantity;
  const planned = estimate?.detail;

  // One line per item: the method may ask for an item at two operations.
  const itemRows = new Map<
    string,
    {
      itemId: string;
      number: string;
      revision: string;
      name: string;
      unit: string;
      plannedQuantity: string | null;
      plannedAmount: string | null;
      quantity: string;
      unpricedQuantity: string;
      amount: string;
    }
  >();
  for (const { id, issued, ...line } of materials) {
    const plan = planned?.materials.find((row) => row.materialId === id);
    const row = itemRows.get(line.itemId) ?? {
      ...line,
      plannedQuantity: null,
      plannedAmount: null,
      quantity: "0",
      unpricedQuantity: "0",
      amount: "0",
    };
    // What the order holds, priced or not: the ledger only knows the priced.
    row.quantity = addDecimal(row.quantity, issued);
    if (plan) {
      row.plannedQuantity = addDecimal(
        row.plannedQuantity ?? "0",
        plan.quantity,
      );
      if (plan.amount !== null) {
        row.plannedAmount = sum([row.plannedAmount, plan.amount]);
      }
    }
    itemRows.set(line.itemId, row);
  }
  for (const spent of byItem) {
    const row = spent.itemId ? itemRows.get(spent.itemId) : undefined;
    if (!row) continue;
    row.amount = sum([row.amount, spent.amount]);
  }
  for (const line of waitingMaterial) {
    const row = itemRows.get(line.itemId);
    if (!row) continue;
    row.unpricedQuantity = addDecimal(row.unpricedQuantity, line.quantity);
  }

  return {
    currency,
    timePricing: pricing,
    /** Only told when it is the reason time can't be priced. */
    ratesCurrency: pricing === "other_currency" ? costing.currency : null,
    totals: {
      labour: of("labour"),
      machine: of("machine"),
      overhead: of("overhead"),
      material: of("material"),
      other: of("other"),
      outside: of("outside"),
      charged,
      received: negate(of("output"), AMOUNT_SCALE),
      variance: negate(of("variance"), AMOUNT_SCALE),
      writtenOff: negate(of("write_off"), AMOUNT_SCALE),
      inProgress: sum(byKind.map((row) => row.amount)),
    },
    unitCost:
      compareDecimal(good, "0") > 0 && !isZero(charged)
        ? divideDecimal(charged, good, AMOUNT_SCALE)
        : null,
    estimate: estimate
      ? {
          quantity: addDecimal(estimate.quantity, "0"),
          labour: sum([estimate.labour]),
          machine: sum([estimate.machine]),
          overhead: sum([estimate.overhead]),
          material: sum([estimate.material]),
          total: sum([
            estimate.labour,
            estimate.machine,
            estimate.overhead,
            estimate.material,
          ]),
          incomplete: estimate.incomplete,
          createdAt: estimate.createdAt,
        }
      : null,
    operations: operations.map((operation) => {
      const plan = planned?.operations.find(
        (row) => row.operationId === operation.id,
      );
      const time = worked.find((row) => row.operationId === operation.id);
      const spent = byOperation.filter(
        (row) =>
          row.operationId === operation.id &&
          ["labour", "machine", "overhead", "outside"].includes(row.kind),
      );
      return {
        ...operation,
        plannedMinutes: plan
          ? addDecimal(plan.setupMinutes, plan.runMinutes)
          : null,
        plannedAmount:
          plan && (plan.labour ?? plan.machine ?? plan.overhead) !== null
            ? sum([plan.labour, plan.machine, plan.overhead])
            : null,
        labourSeconds: time?.labour ?? 0,
        machineSeconds: time?.machine ?? 0,
        unpricedSeconds: waitingTime
          .filter((row) => row.operationId === operation.id)
          .reduce((all, row) => all + row.seconds, 0),
        amount: sum(spent.map((row) => row.amount)),
      };
    }),
    materials: [...itemRows.values()],
    manual,
    unpriced: {
      seconds: waitingTime.reduce((all, row) => all + row.seconds, 0),
      items: [
        ...new Map(
          waitingMaterial.map((row) => [
            row.itemId,
            {
              id: row.itemId,
              number: row.number,
              revision: row.revision,
              name: row.name,
            },
          ]),
        ).values(),
      ],
    },
  };
}
