import { compareDecimal, decimalPlaces, isDecimalString } from "@margaya/apps";
import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  itemTable,
  lotTable,
  productionReasonTable,
  unitTable,
  type WorkOrderQuantityKind,
  workOrderDependencyTable,
  workOrderOperationTable,
  workOrderQuantityTable,
  workOrderTable,
  workOrderUnitTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import type { PostingContext, PostingProblem } from "../utils/posting";
import type {
  WorkOrderOperationRow,
  WorkOrderRow,
} from "../work-order/service";
import { completedPieces, lastOperations, scrappedPieces } from "./progress";

// Pieces reported at operations: what may be reported, the counters they
// add up to, and the units they are about. operations.ts writes the rows.

export async function loadOrderOperations(executor: Executor, orderId: string) {
  const operations = await executor
    .select()
    .from(workOrderOperationTable)
    .where(eq(workOrderOperationTable.workOrderId, orderId))
    .orderBy(workOrderOperationTable.position, workOrderOperationTable.id);
  const links = operations.length
    ? await executor
        .select({
          operationId: workOrderDependencyTable.operationId,
          dependsOnId: workOrderDependencyTable.dependsOnId,
        })
        .from(workOrderDependencyTable)
        .where(
          inArray(
            workOrderDependencyTable.operationId,
            operations.map(({ id }) => id),
          ),
        )
    : [];
  return { operations, links };
}

/**
 * The order's completed and scrapped pieces again, from its operations. Call
 * it on a locked order after a report, or after an operation came or went.
 */
export async function refreshOrderProgress(
  context: PostingContext,
  order: WorkOrderRow,
): Promise<WorkOrderRow> {
  const { operations, links } = await loadOrderOperations(context.tx, order.id);
  const values = {
    completedQuantity: completedPieces(operations, links),
    scrappedQuantity: scrappedPieces(operations),
  };
  await context.tx
    .update(workOrderTable)
    .set(values)
    .where(eq(workOrderTable.id, order.id));
  return { ...order, ...values };
}

const COUNTER = {
  good: "goodQuantity",
  scrap: "scrappedQuantity",
  rework: "reworkedQuantity",
} as const satisfies Record<WorkOrderQuantityKind, string>;

export async function addToCounter(
  context: PostingContext,
  operationId: string,
  kind: WorkOrderQuantityKind,
  quantity: string,
): Promise<WorkOrderOperationRow> {
  const column = workOrderOperationTable[COUNTER[kind]];
  const [operation] = await context.tx
    .update(workOrderOperationTable)
    .set({ [COUNTER[kind]]: sql`${column} + ${quantity}::numeric` })
    .where(eq(workOrderOperationTable.id, operationId))
    .returning();
  if (!operation) {
    throw new HTTPException(404, { message: "Operation not found" });
  }
  return operation;
}

/** More than zero, in no more decimals than the item's unit takes. */
export async function assertPieces(
  executor: Executor,
  itemId: string,
  quantity: string,
): Promise<void> {
  if (!isDecimalString(quantity) || compareDecimal(quantity, "0") <= 0) {
    throw new HTTPException(400, {
      message: "The quantity must be more than zero",
    });
  }
  const [unit] = await executor
    .select({ decimals: unitTable.decimals, code: unitTable.code })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(eq(itemTable.id, itemId))
    .limit(1);
  if (unit && decimalPlaces(quantity) > unit.decimals) {
    throw new HTTPException(400, {
      message: `${unit.code} takes at most ${unit.decimals} decimals`,
    });
  }
}

/** The name of an active reason of the workspace; 400 for another one. */
export async function loadReason(
  executor: Executor,
  workspaceId: string,
  kind: WorkOrderQuantityKind,
  reasonId: string | null | undefined,
): Promise<string | null> {
  if (!reasonId || kind === "good") return null;
  const [reason] = await executor
    .select({ name: productionReasonTable.name })
    .from(productionReasonTable)
    .where(
      and(
        eq(productionReasonTable.id, reasonId),
        eq(productionReasonTable.workspaceId, workspaceId),
        eq(productionReasonTable.kind, kind),
        eq(productionReasonTable.active, true),
      ),
    )
    .limit(1);
  if (!reason) {
    throw new HTTPException(400, { message: "Choose a reason from the list" });
  }
  return reason.name;
}

export function loadOrderUnits(executor: Executor, orderId: string) {
  return executor
    .select({
      lotId: workOrderUnitTable.lotId,
      number: lotTable.number,
      kind: lotTable.kind,
      lotStatus: lotTable.status,
      status: workOrderUnitTable.status,
    })
    .from(workOrderUnitTable)
    .innerJoin(lotTable, eq(lotTable.id, workOrderUnitTable.lotId))
    .where(eq(workOrderUnitTable.workOrderId, orderId))
    .orderBy(workOrderUnitTable.position, workOrderUnitTable.id);
}
export type OrderUnit = Awaited<ReturnType<typeof loadOrderUnits>>[number];

async function goodAt(
  executor: Executor,
  operationId: string,
  lotId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({
      good: sql<string>`coalesce(sum(${workOrderQuantityTable.quantity}), 0)::text`,
    })
    .from(workOrderQuantityTable)
    .where(
      and(
        eq(workOrderQuantityTable.operationId, operationId),
        eq(workOrderQuantityTable.lotId, lotId),
        eq(workOrderQuantityTable.kind, "good"),
      ),
    );
  return compareDecimal(row?.good ?? "0", "0") > 0;
}

/** Which unit a report is about, and why it can't be. */
export async function unitOfReport(
  executor: Executor,
  order: WorkOrderRow,
  operation: WorkOrderOperationRow,
  input: {
    kind: WorkOrderQuantityKind;
    quantity: string;
    lotId?: string | null;
  },
): Promise<{ unit: OrderUnit | null; problems: PostingProblem[] }> {
  const units = await loadOrderUnits(executor, order.id);
  const block = (
    code: string,
    message: string,
    values: PostingProblem["values"] = {},
  ): PostingProblem => ({
    code,
    severity: "block",
    message,
    values,
    target: { type: "work_order_operation", id: operation.id },
  });
  // A batch order makes one batch, so nobody has to name it.
  const only =
    units.length === 1 && units[0]?.kind === "batch" ? units[0] : null;
  const unit = input.lotId
    ? (units.find(({ lotId }) => lotId === input.lotId) ?? null)
    : only;
  if (!unit) {
    if (input.lotId) {
      return {
        unit,
        problems: [
          block("unit_unknown", `${order.number} does not make this unit.`),
        ],
      };
    }
    // A scrapped serial unit must never be received, so it has to be named.
    const mustName =
      input.kind === "scrap" && units.some(({ kind }) => kind === "serial");
    return {
      unit,
      problems: mustName
        ? [block("unit_required", "Say which unit is scrapped.")]
        : [],
    };
  }

  const values = { number: unit.number };
  const problems: PostingProblem[] = [];
  if (unit.lotStatus !== "available") {
    problems.push(
      block(
        "lot_on_hold",
        `${unit.number} is ${unit.lotStatus === "rejected" ? "rejected" : "on hold"}.`,
        { numbers: unit.number, count: 1 },
      ),
    );
  }
  if (unit.kind === "serial") {
    if (unit.status === "scrapped") {
      problems.push(
        block("unit_scrapped", `${unit.number} is scrapped.`, values),
      );
    }
    if (compareDecimal(input.quantity, "1") !== 0) {
      problems.push(
        block("unit_quantity", "A unit with a serial number is one piece."),
      );
    }
    if (
      input.kind === "good" &&
      (await goodAt(executor, operation.id, unit.lotId))
    ) {
      problems.push(
        block(
          "unit_reported",
          `${unit.number} is already reported good here.`,
          values,
        ),
      );
    }
  }
  return { unit, problems };
}

/** A unit's status from what was reported about it. */
export async function refreshUnit(
  context: PostingContext,
  order: WorkOrderRow,
  lotId: string,
): Promise<void> {
  const { tx } = context;
  const unit = (await loadOrderUnits(tx, order.id)).find(
    (one) => one.lotId === lotId,
  );
  if (!unit) return;
  const rows = await tx
    .select({
      operationId: workOrderQuantityTable.operationId,
      kind: workOrderQuantityTable.kind,
      total: sql<string>`sum(${workOrderQuantityTable.quantity})::text`,
    })
    .from(workOrderQuantityTable)
    .where(
      and(
        eq(workOrderQuantityTable.workOrderId, order.id),
        eq(workOrderQuantityTable.lotId, lotId),
      ),
    )
    .groupBy(workOrderQuantityTable.operationId, workOrderQuantityTable.kind);
  const reported = rows.filter((row) => compareDecimal(row.total, "0") > 0);
  const has = (kind: WorkOrderQuantityKind, operationId?: string) =>
    reported.some(
      (row) =>
        row.kind === kind && (!operationId || row.operationId === operationId),
    );
  const { operations, links } = await loadOrderOperations(tx, order.id);
  const last = lastOperations(operations, links);

  let status: OrderUnit["status"] = "planned";
  if (has("good") || has("rework")) status = "in_progress";
  if (unit.kind === "serial") {
    // A batch is finished when it is received (work-order-material).
    if (last.length > 0 && last.every(({ id }) => has("good", id))) {
      status = "completed";
    }
    if (has("scrap")) status = "scrapped";
  } else if (unit.status === "completed") {
    status = "completed";
  }
  if (status === unit.status) return;
  await tx
    .update(workOrderUnitTable)
    .set({ status })
    .where(
      and(
        eq(workOrderUnitTable.workOrderId, order.id),
        eq(workOrderUnitTable.lotId, lotId),
      ),
    );
}
