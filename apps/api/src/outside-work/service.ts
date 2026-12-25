import {
  addDecimal,
  compareDecimal,
  isDecimalString,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  itemTable,
  processTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  supplierProcessTable,
  supplierTable,
  workOrderOperationTable,
  workOrderOutsideTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { effectiveQuantity } from "../inventory-document/lines";
import { publishWorkOrderEvent } from "../production/platform";
import { WORK_ORDER_EVENTS } from "../production/types";
import { announce, remember } from "../production-floor/notes";
import {
  finishOperation,
  reportQuantity,
} from "../production-floor/operations";
import { assertPieces } from "../production-floor/reports";
import { createPurchaseOrder } from "../purchase-order/create";
import { loadSupplier } from "../supplier/lookup";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import { lockOperation, type WorkOrderRow } from "../work-order/service";
import { postOutsideCost, reverseCosts } from "../work-order-cost/ledger";

// Outside processing. A supplier does one operation of an order: the
// order's own task gets a purchase order with one service line, the
// operation waits off the floor, and receiving that line reports the pieces
// back, finishes the operation and charges the order the line's price for
// the pieces received (work-order-cost/ledger.ts). Prices stay on the
// purchase order, the supplier's process list and the order's cost ledger;
// events carry pieces and names only.

const bad = (message: string): never => {
  throw new HTTPException(400, { message });
};
const conflict = (message: string): never => {
  throw new HTTPException(409, { message });
};

const OPEN_ORDER = ["draft", "released", "in_progress", "paused"];

// ---- What a supplier can do ----

export type SupplierProcessInput = {
  unitPrice?: string;
  minimumPrice?: string;
  currency?: string;
  leadDays?: number;
  note?: string | null;
};

function money(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (!isDecimalString(value) || value.startsWith("-")) {
    bad(`${field}: a number of zero or more`);
  }
  return value;
}

export async function listSupplierProcesses(
  executor: Executor,
  workspaceId: string,
  where: { supplierId?: string; processId?: string },
) {
  return executor
    .select({
      id: supplierProcessTable.id,
      supplierId: supplierProcessTable.supplierId,
      supplierName: supplierTable.name,
      processId: supplierProcessTable.processId,
      processName: processTable.name,
      unitPrice: supplierProcessTable.unitPrice,
      minimumPrice: supplierProcessTable.minimumPrice,
      currency: supplierProcessTable.currency,
      leadDays: supplierProcessTable.leadDays,
      note: supplierProcessTable.note,
    })
    .from(supplierProcessTable)
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, supplierProcessTable.supplierId),
    )
    .innerJoin(
      processTable,
      eq(processTable.id, supplierProcessTable.processId),
    )
    .where(
      and(
        eq(supplierProcessTable.workspaceId, workspaceId),
        where.supplierId
          ? eq(supplierProcessTable.supplierId, where.supplierId)
          : undefined,
        where.processId
          ? eq(supplierProcessTable.processId, where.processId)
          : undefined,
        // Who can do a process: only suppliers in use can take the work.
        where.processId ? eq(supplierTable.status, "active") : undefined,
      ),
    )
    .orderBy(asc(processTable.name), asc(supplierTable.name));
}

/** Adds or changes what a supplier charges and takes for a process. */
export async function setSupplierProcess(
  executor: Executor,
  input: {
    workspaceId: string;
    userId: string;
    supplierId: string;
    processId: string;
  } & SupplierProcessInput,
): Promise<void> {
  const supplier = await loadSupplier(
    executor,
    input.workspaceId,
    input.supplierId,
  );
  const [process] = await executor
    .select({ id: processTable.id })
    .from(processTable)
    .where(
      and(
        eq(processTable.id, input.processId),
        eq(processTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  if (!process) throw new HTTPException(404, { message: "Process not found" });
  if (
    input.leadDays !== undefined &&
    (!Number.isInteger(input.leadDays) ||
      input.leadDays < 0 ||
      input.leadDays > 3650)
  ) {
    bad("leadDays: a whole number of days from 0 to 3650");
  }
  const values = {
    unitPrice: money(input.unitPrice, "unitPrice"),
    minimumPrice: money(input.minimumPrice, "minimumPrice"),
    currency: input.currency?.toUpperCase(),
    leadDays: input.leadDays,
    note: input.note === undefined ? undefined : input.note?.trim() || null,
  };
  const defined = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  );
  await executor
    .insert(supplierProcessTable)
    .values({
      workspaceId: input.workspaceId,
      supplierId: supplier.id,
      processId: process.id,
      currency: supplier.currency,
      createdBy: input.userId,
      ...defined,
    })
    .onConflictDoUpdate({
      target: [supplierProcessTable.supplierId, supplierProcessTable.processId],
      set: { ...defined, updatedAt: new Date() },
    });
}

export async function removeSupplierProcess(
  executor: Executor,
  input: { workspaceId: string; supplierId: string; processId: string },
): Promise<void> {
  const removed = await executor
    .delete(supplierProcessTable)
    .where(
      and(
        eq(supplierProcessTable.workspaceId, input.workspaceId),
        eq(supplierProcessTable.supplierId, input.supplierId),
        eq(supplierProcessTable.processId, input.processId),
      ),
    )
    .returning({ id: supplierProcessTable.id });
  if (removed.length === 0) {
    throw new HTTPException(404, {
      message: "This supplier has no such process",
    });
  }
}

// ---- Outside orders on a work order ----

/** The service line's price: per piece, and the minimum as a setup price. */
export function outsidePrice(input: {
  unitPrice: string;
  minimumPrice: string;
  quantity: string;
}): { unitPrice: string; setupPrice: string } {
  const total = multiplyDecimal(input.unitPrice, input.quantity, 6);
  const topUp = addDecimal(input.minimumPrice, `-${total}`, 6);
  return {
    unitPrice: input.unitPrice,
    setupPrice:
      compareDecimal(topUp, "0", 6) > 0 ? roundDecimal(topUp, 2) : "0",
  };
}

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A process of the "outside" type. */
export async function isOutsideOperation(
  executor: Executor,
  processId: string | null,
): Promise<boolean> {
  if (!processId) return false;
  const [row] = await executor
    .select({ type: processTable.type })
    .from(processTable)
    .where(eq(processTable.id, processId))
    .limit(1);
  return row?.type === "outside";
}

function outsideEvent(
  context: PostingContext,
  place: {
    order: WorkOrderRow;
    operation: typeof workOrderOperationTable.$inferSelect;
  },
  userId: string | null,
  name: (typeof WORK_ORDER_EVENTS)["outsideOrdered" | "outsideReceived"],
  outside: {
    id: string;
    supplier: string;
    quantity: string;
    receivedQuantity: string;
    purchaseOrderNumber: string | null;
  },
) {
  announce(context, place, userId);
  context.afterCommit(() => {
    const { order, operation } = place;
    publishWorkOrderEvent(name, {
      workspaceId: order.workspaceId,
      projectId: order.projectId,
      taskId: order.taskId,
      userId,
      workOrder: { id: order.id, number: order.number, status: order.status },
      operation: {
        id: operation.id,
        name: operation.name,
        workCenterId: operation.workCenterId,
      },
      outside: {
        ...outside,
        quantity: roundDecimal(outside.quantity),
        receivedQuantity: roundDecimal(outside.receivedQuantity),
      },
    });
  });
}

/**
 * Sends an outside operation to a supplier: a draft purchase order with one
 * service line on the order's task. The caller checked work_order:update and
 * purchase_order:create, with Purchasing on.
 */
export async function sendOutside(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    operationId: string;
    supplierId: string;
    quantity?: string;
    dueDate?: string | null;
  },
): Promise<{
  id: string;
  purchaseOrderId: string;
  purchaseOrderNumber: string;
}> {
  const { tx } = context;
  const place = await lockOperation(
    context,
    input.workspaceId,
    input.operationId,
  );
  const { order, operation } = place;
  if (!OPEN_ORDER.includes(order.status)) {
    conflict("This order is finished; nothing more goes out.");
  }
  if (["done", "cancelled"].includes(operation.status)) {
    conflict("This operation is finished.");
  }
  if (!(await isOutsideOperation(tx, operation.processId))) {
    bad("Only an operation of an outside process goes to a supplier.");
  }
  const [already] = await tx
    .select({
      id: workOrderOutsideTable.id,
      status: workOrderOutsideTable.status,
      receivedQuantity: workOrderOutsideTable.receivedQuantity,
      purchaseOrderStatus: purchaseOrderTable.status,
    })
    .from(workOrderOutsideTable)
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, workOrderOutsideTable.purchaseOrderId),
    )
    .where(eq(workOrderOutsideTable.operationId, operation.id))
    .limit(1);
  // Its purchase order was deleted or cancelled: nobody has the work.
  const nobodyHasIt =
    already?.status === "ordered" &&
    compareDecimal(already.receivedQuantity, "0") === 0 &&
    (already.purchaseOrderStatus ?? "cancelled") === "cancelled";
  if (already && already.status !== "cancelled" && !nobodyHasIt) {
    conflict("This operation is already with a supplier.");
  }
  const quantity = input.quantity ?? operation.targetQuantity;
  await assertPieces(tx, order.itemId, quantity);
  if (compareDecimal(quantity, operation.targetQuantity) > 0) {
    bad(
      `quantity: only ${roundDecimal(operation.targetQuantity)} pieces are planned here`,
    );
  }
  const supplier = await loadSupplier(tx, input.workspaceId, input.supplierId);
  const [offer] = operation.processId
    ? await tx
        .select()
        .from(supplierProcessTable)
        .where(
          and(
            eq(supplierProcessTable.supplierId, supplier.id),
            eq(supplierProcessTable.processId, operation.processId),
          ),
        )
        .limit(1)
    : [];
  const [item] = await tx
    .select({
      number: itemTable.number,
      name: itemTable.name,
      unitId: itemTable.unitId,
    })
    .from(itemTable)
    .where(eq(itemTable.id, order.itemId))
    .limit(1);
  const today = await workspaceToday(input.workspaceId, tx);
  const dueDate =
    input.dueDate ??
    (offer && offer.leadDays > 0 ? addDays(today, offer.leadDays) : null);
  const price = offer
    ? outsidePrice({
        unitPrice: offer.unitPrice,
        minimumPrice: offer.minimumPrice,
        quantity,
      })
    : null;
  const purchase = await createPurchaseOrder(context, {
    workspaceId: input.workspaceId,
    userId: input.userId,
    supplierId: supplier.id,
    currency: offer?.currency,
    requiredDate: dueDate,
    projectId: order.projectId,
    taskId: order.taskId,
    lines: [
      {
        kind: "service",
        description:
          `${order.number} · ${operation.name} · ${item?.number ?? ""} ${item?.name ?? ""}`.trim(),
        quantity,
        // In the item's unit, so a receipt counts whole pieces too.
        unitId: item?.unitId,
        ...(price && {
          unitPrice: price.unitPrice,
          setupPrice: price.setupPrice,
        }),
        requiredDate: dueDate,
        taskId: order.taskId,
      },
    ],
  });
  const [line] = await tx
    .select({ id: purchaseOrderLineTable.id })
    .from(purchaseOrderLineTable)
    .where(eq(purchaseOrderLineTable.orderId, purchase.id))
    .limit(1);
  const values = {
    workspaceId: input.workspaceId,
    workOrderId: order.id,
    operationId: operation.id,
    supplierId: supplier.id,
    supplierProcessId: offer?.id ?? null,
    status: "ordered" as const,
    quantity,
    receivedQuantity: "0",
    purchaseOrderId: purchase.id,
    purchaseOrderLineId: line?.id ?? null,
    dueDate,
    createdBy: input.userId,
    updatedAt: new Date(),
  };
  const [row] = already
    ? await tx
        .update(workOrderOutsideTable)
        .set(values)
        .where(eq(workOrderOutsideTable.id, already.id))
        .returning({ id: workOrderOutsideTable.id })
    : await tx
        .insert(workOrderOutsideTable)
        .values(values)
        .returning({ id: workOrderOutsideTable.id });
  if (!row) throw new HTTPException(500, { message: "Not saved" });
  await remember(context, order, input.userId, "outside_ordered", {
    operation: operation.name,
    supplier: supplier.name,
    quantity: roundDecimal(quantity),
    purchaseOrder: purchase.number,
  });
  outsideEvent(context, place, input.userId, WORK_ORDER_EVENTS.outsideOrdered, {
    id: row.id,
    supplier: supplier.name,
    quantity,
    receivedQuantity: "0",
    purchaseOrderNumber: purchase.number,
  });
  return {
    id: row.id,
    purchaseOrderId: purchase.id,
    purchaseOrderNumber: purchase.number,
  };
}

/** The order's outside work, newest first. No prices. */
export async function listOutside(executor: Executor, workOrderId: string) {
  const rows = await executor
    .select({
      id: workOrderOutsideTable.id,
      operationId: workOrderOutsideTable.operationId,
      operationName: workOrderOperationTable.name,
      supplierId: workOrderOutsideTable.supplierId,
      supplierName: supplierTable.name,
      status: workOrderOutsideTable.status,
      quantity: workOrderOutsideTable.quantity,
      receivedQuantity: workOrderOutsideTable.receivedQuantity,
      purchaseOrderId: workOrderOutsideTable.purchaseOrderId,
      purchaseOrderNumber: purchaseOrderTable.number,
      purchaseOrderStatus: purchaseOrderTable.status,
      dueDate: workOrderOutsideTable.dueDate,
      createdAt: workOrderOutsideTable.createdAt,
    })
    .from(workOrderOutsideTable)
    .innerJoin(
      workOrderOperationTable,
      eq(workOrderOperationTable.id, workOrderOutsideTable.operationId),
    )
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, workOrderOutsideTable.supplierId),
    )
    .leftJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, workOrderOutsideTable.purchaseOrderId),
    )
    .where(eq(workOrderOutsideTable.workOrderId, workOrderId))
    .orderBy(asc(workOrderOperationTable.position));
  return rows.map((row) => ({
    ...row,
    quantity: roundDecimal(row.quantity),
    receivedQuantity: roundDecimal(row.receivedQuantity),
    createdAt: row.createdAt.toISOString(),
  }));
}

/** The row as it is now, held to the end. Lock its operation first. */
async function lockOutside(tx: PostingContext["tx"], id: string) {
  const [row] = await tx
    .select()
    .from(workOrderOutsideTable)
    .where(eq(workOrderOutsideTable.id, id))
    .for("update");
  return row;
}

/** Takes the operation back in house. Refused once anything came back. */
export async function cancelOutside(
  context: PostingContext,
  input: { workspaceId: string; userId: string; outsideId: string },
): Promise<void> {
  const { tx } = context;
  const [target] = await tx
    .select({ operationId: workOrderOutsideTable.operationId })
    .from(workOrderOutsideTable)
    .where(
      and(
        eq(workOrderOutsideTable.id, input.outsideId),
        eq(workOrderOutsideTable.workspaceId, input.workspaceId),
      ),
    )
    .limit(1);
  const place =
    target &&
    (await lockOperation(context, input.workspaceId, target.operationId));
  // Read under the lock: a receipt may have come in while this waited.
  const found = target && (await lockOutside(tx, input.outsideId));
  if (!place || !found)
    throw new HTTPException(404, { message: "Outside order not found" });
  if (found.status !== "ordered")
    conflict("Only work still out can be called back.");
  if (compareDecimal(found.receivedQuantity, "0") > 0) {
    conflict("Pieces already came back. Correct the receipt first.");
  }
  await tx
    .update(workOrderOutsideTable)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(eq(workOrderOutsideTable.id, found.id));
  await remember(context, place.order, input.userId, "outside_cancelled", {
    operation: place.operation.name,
  });
  announce(context, place, input.userId);
}

/**
 * Runs a floor write in a savepoint, accepting its warnings except the ones
 * a person has to decide; false when refused.
 */
async function tryOnFloor(
  context: PostingContext,
  run: (inner: PostingContext, acknowledged: string[]) => Promise<unknown>,
  forPeople: readonly string[] = [],
): Promise<boolean> {
  let acknowledged: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const steps: (() => unknown)[] = [];
    try {
      await context.tx.transaction((tx) =>
        run({ tx, afterCommit: (step) => void steps.push(step) }, acknowledged),
      );
      for (const step of steps) context.afterCommit(step);
      return true;
    } catch (error) {
      if (!(error instanceof HTTPException) || error.status >= 500) throw error;
      if (error.status !== 409 || !error.res || attempt > 0) return false;
      const body = (await error.res
        .clone()
        .json()
        .catch(() => null)) as { problems?: PostingProblem[] } | null;
      const problems = body?.problems ?? [];
      if (
        problems.length === 0 ||
        problems.some(
          (p) => p.severity === "block" || forPeople.includes(p.code),
        )
      ) {
        return false;
      }
      acknowledged = problems.map((problem) => problem.code);
    }
  }
  return false;
}

/**
 * The pieces a receipt reports: what just arrived, or more when the floor
 * refused an earlier receipt and nobody reported it since. Never more than
 * the operation still misses.
 */
export function piecesToReport(input: {
  arrived: string;
  back: string;
  good: string;
  scrapped: string;
  target: string;
}): string {
  const more = (a: string, b: string) => (compareDecimal(a, b) > 0 ? a : b);
  const wanted = more(input.arrived, addDecimal(input.back, `-${input.good}`));
  const open = addDecimal(
    addDecimal(input.target, `-${input.good}`),
    `-${input.scrapped}`,
  );
  const pieces = compareDecimal(wanted, open) > 0 ? open : wanted;
  return more(pieces, "0");
}

/** The receipt's lines of these purchase lines, and the receipt's day. */
async function receiptLines(
  tx: PostingContext["tx"],
  documentId: string | undefined,
  lineIds: readonly string[],
) {
  if (!documentId) return { postingDate: null, lines: [] };
  const lines = await tx
    .select({
      id: inventoryDocumentLineTable.id,
      sourceLineId: inventoryDocumentLineTable.sourceLineId,
      quantity: inventoryDocumentLineTable.quantity,
      correctedQuantity: inventoryDocumentLineTable.correctedQuantity,
      postingDate: inventoryDocumentTable.postingDate,
    })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(
      and(
        eq(inventoryDocumentLineTable.documentId, documentId),
        inArray(inventoryDocumentLineTable.sourceLineId, [...lineIds]),
      ),
    );
  return { postingDate: lines[0]?.postingDate ?? null, lines };
}

/**
 * Called by a purchase receipt after its lines are counted: the pieces
 * that came back are reported good on their operations, and the operation
 * finishes once all are back. Where the floor refuses (an earlier operation
 * still open, a required step), the count is kept and people finish by hand.
 * With the receipt's document, each of its lines charges the order the
 * purchase line's price for the pieces it booked.
 */
export async function receiveOutsideWork(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string;
    lineIds: readonly string[];
    /** The receipt: its lines are what the order is charged for. */
    documentId?: string;
  },
): Promise<void> {
  if (input.lineIds.length === 0) return;
  const { tx } = context;
  const rows = await tx
    .select({
      id: workOrderOutsideTable.id,
      operationId: workOrderOutsideTable.operationId,
      lineId: purchaseOrderLineTable.id,
      lineReceived: purchaseOrderLineTable.receivedQuantity,
      lineQuantity: purchaseOrderLineTable.quantity,
      unitPrice: purchaseOrderLineTable.unitPrice,
      setupPrice: purchaseOrderLineTable.setupPrice,
      currency: purchaseOrderTable.currency,
      supplier: supplierTable.name,
      purchaseOrderNumber: purchaseOrderTable.number,
    })
    .from(workOrderOutsideTable)
    .innerJoin(
      purchaseOrderLineTable,
      eq(purchaseOrderLineTable.id, workOrderOutsideTable.purchaseOrderLineId),
    )
    .innerJoin(
      purchaseOrderTable,
      eq(purchaseOrderTable.id, purchaseOrderLineTable.orderId),
    )
    .innerJoin(
      supplierTable,
      eq(supplierTable.id, workOrderOutsideTable.supplierId),
    )
    .where(
      and(
        inArray(workOrderOutsideTable.purchaseOrderLineId, [...input.lineIds]),
        eq(workOrderOutsideTable.workspaceId, input.workspaceId),
        ne(workOrderOutsideTable.status, "cancelled"),
      ),
    )
    .orderBy(asc(workOrderOutsideTable.workOrderId));
  const receipt = await receiptLines(tx, input.documentId, input.lineIds);
  for (const row of rows) {
    const { id, operationId, lineReceived, supplier, purchaseOrderNumber } =
      row;
    // The order's lock first, as everywhere on the floor; then the row as it
    // is now, for someone may have taken the work back meanwhile.
    const { order, operation } = await lockOperation(
      context,
      input.workspaceId,
      operationId,
    );
    const outside = await lockOutside(tx, id);
    if (!outside || outside.status === "cancelled") continue;
    // The supplier is paid for every piece the receipt booked, even past
    // what the operation still needed.
    if (receipt.postingDate) {
      await postOutsideCost(context, {
        order,
        userId: input.userId,
        entryDate: receipt.postingDate,
        currency: row.currency,
        lines: receipt.lines
          .filter((line) => line.sourceLineId === row.lineId)
          .map((line) => ({
            documentLineId: line.id,
            operationId: outside.operationId,
            pieces: effectiveQuantity(line),
            lineQuantity: row.lineQuantity,
            unitPrice: row.unitPrice,
            setupPrice: row.setupPrice,
            note: `${supplier} · ${purchaseOrderNumber}`,
          })),
      });
    }
    const back =
      compareDecimal(lineReceived, outside.quantity) > 0
        ? outside.quantity
        : lineReceived;
    const arrived = addDecimal(back, `-${outside.receivedQuantity}`);
    if (compareDecimal(arrived, "0") <= 0) continue;
    const done = compareDecimal(back, outside.quantity) >= 0;
    await tx
      .update(workOrderOutsideTable)
      .set({
        receivedQuantity: back,
        status: done ? "received" : "ordered",
        updatedAt: new Date(),
      })
      .where(eq(workOrderOutsideTable.id, outside.id));
    const call = {
      workspaceId: input.workspaceId,
      userId: input.userId,
      operationId: outside.operationId,
    };
    const pieces = piecesToReport({
      arrived,
      back,
      good: operation.goodQuantity,
      scrapped: operation.scrappedQuantity,
      target: operation.targetQuantity,
    });
    if (compareDecimal(pieces, "0") > 0) {
      await tryOnFloor(context, (inner, acknowledgedWarnings) =>
        reportQuantity(inner, {
          ...call,
          kind: "good",
          quantity: pieces,
          note: `${supplier} · ${purchaseOrderNumber}`,
          keepOpen: true,
          forOthers: true,
          acknowledgedWarnings,
        }),
      );
    }
    if (done) {
      // Finishing short is a person's call, never a receipt's.
      await tryOnFloor(
        context,
        (inner, acknowledgedWarnings) =>
          finishOperation(inner, { ...call, acknowledgedWarnings }),
        ["finish_short", "nothing_reported"],
      );
    }
    const place = await lockOperation(
      context,
      input.workspaceId,
      outside.operationId,
    );
    outsideEvent(
      context,
      place,
      input.userId,
      WORK_ORDER_EVENTS.outsideReceived,
      {
        id: outside.id,
        supplier,
        quantity: outside.quantity,
        receivedQuantity: back,
        purchaseOrderNumber,
      },
    );
  }
}

/**
 * A receipt was voided or corrected: the count follows the purchase line
 * again, and what its lines charged the orders comes off (a corrected line
 * by its share). What was reported on the floor stays; people take it back
 * there.
 */
export async function recountOutsideWork(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId?: string | null;
    lineIds: readonly string[];
    /** The receipt's lines taken back, with what each gives back. */
    reversed?: readonly { lineId: string; quantity: string }[];
  },
): Promise<void> {
  if (input.lineIds.length === 0) return;
  const { tx } = context;
  await takeBackOutsideCost(context, input);
  const rows = await tx
    .select({
      id: workOrderOutsideTable.id,
      operationId: workOrderOutsideTable.operationId,
      lineReceived: purchaseOrderLineTable.receivedQuantity,
    })
    .from(workOrderOutsideTable)
    .innerJoin(
      purchaseOrderLineTable,
      eq(purchaseOrderLineTable.id, workOrderOutsideTable.purchaseOrderLineId),
    )
    .where(
      and(
        inArray(workOrderOutsideTable.purchaseOrderLineId, [...input.lineIds]),
        eq(workOrderOutsideTable.workspaceId, input.workspaceId),
        ne(workOrderOutsideTable.status, "cancelled"),
      ),
    )
    .orderBy(asc(workOrderOutsideTable.workOrderId));
  for (const { id, operationId, lineReceived } of rows) {
    await lockOperation(context, input.workspaceId, operationId);
    const outside = await lockOutside(tx, id);
    if (!outside || outside.status === "cancelled") continue;
    const back =
      compareDecimal(lineReceived, outside.quantity) > 0
        ? outside.quantity
        : lineReceived;
    if (compareDecimal(back, outside.receivedQuantity) === 0) continue;
    await tx
      .update(workOrderOutsideTable)
      .set({
        receivedQuantity: back,
        status:
          compareDecimal(back, outside.quantity) >= 0 ? "received" : "ordered",
        updatedAt: new Date(),
      })
      .where(eq(workOrderOutsideTable.id, outside.id));
  }
}

/** What voided or corrected receipt lines charged their orders comes off. */
async function takeBackOutsideCost(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId?: string | null;
    reversed?: readonly { lineId: string; quantity: string }[];
  },
): Promise<void> {
  const reversed = input.reversed ?? [];
  if (reversed.length === 0) return;
  const lines = new Map(
    (
      await context.tx
        .select({
          id: inventoryDocumentLineTable.id,
          quantity: inventoryDocumentLineTable.quantity,
          correctedQuantity: inventoryDocumentLineTable.correctedQuantity,
        })
        .from(inventoryDocumentLineTable)
        .where(
          inArray(
            inventoryDocumentLineTable.id,
            reversed.map((entry) => entry.lineId),
          ),
        )
    ).map((line) => [line.id, line]),
  );
  for (const entry of reversed) {
    const line = lines.get(entry.lineId);
    if (!line) continue;
    const before = effectiveQuantity(line);
    await reverseCosts(context, {
      workspaceId: input.workspaceId,
      userId: input.userId ?? null,
      sourceType: "document_line",
      sourceIds: [line.id],
      ...(compareDecimal(entry.quantity, before) < 0
        ? { share: { quantity: entry.quantity, of: before } }
        : {}),
    });
  }
}
