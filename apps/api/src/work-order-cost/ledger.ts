import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
} from "@margaya/apps";
import { createId } from "@paralleldrive/cuid2";
import { and, eq, exists, sql } from "drizzle-orm";
import { exchangeRateOn } from "../costing/exchange";
import {
  inventoryDocumentLineTable,
  inventoryDocumentTable,
  productionSettingsTable,
  type WorkOrderCostSource,
  workOrderCostTable,
  workOrderMaterialTable,
  workOrderTable,
} from "../database/schema";
import { fifoCostsOfLines, setReturnLayerCost } from "../finance/fifo";
import type { Executor } from "../inventory/catalog";
import {
  recordProductionCost,
  takeBackReceiptCost,
} from "../item-cost/service";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import type {
  PostingContext,
  PostingProblem,
  Transaction,
} from "../utils/posting";
import type { WorkOrderRow } from "../work-order/service";
import {
  AMOUNT_SCALE,
  isZero,
  minDecimal,
  negate,
  outsideAmount,
  quantityAmount,
  receivedShare,
} from "./amounts";
import { itemCostsIn, writeEstimate } from "./estimate";
import { orderCurrency } from "./rates";
import { recordState } from "./record-state";
import {
  announceCosts,
  insertCosts,
  lockCostOrders,
  type NewCost,
  settleIfFinished,
  standingRows,
  workInProgress,
  writeRest,
  writeReversals,
} from "./rows";
import { loadWorkedTime, syncTimeCosts } from "./time";

// The only writer of work_order_cost and work_order_estimate. Amounts never
// leave through events, sockets, webhooks, logs or MCP. Nothing here fails a
// posting because a rate or a cost is missing: what can't be priced is left
// out, and the order's cost page says so.
//
// Rows are only ever added. A change posts the opposite of what stands and a
// new row, on the original's date. What the rows add up to is the cost still
// in the order: work in progress. It ends at zero when the order is closed or
// cancelled, and stays there.
//
// The project's cost ledger (costing/) prices the same hours at each person's
// rate, for the project's budget. This one prices them at the work center's
// rate, for the order. They are two views of one hour: no total adds them.
//
// Each function runs with the order's row locked, so two postings on one
// order take turns. postTimeCost and reverseCosts lock it themselves; a
// caller that also changes a time entry locks the operation first
// (lockOperation), then the entry, so the two never wait on each other.

/**
 * Prices a stopped time entry of an operation at the work center's rates on
 * the entry's own day; calling it again replaces what it posted before.
 * Deleted or moved entries are taken back with reverseCosts.
 */
export async function postTimeCost(
  context: PostingContext,
  input: { workspaceId: string; timeEntryId: string; userId: string | null },
): Promise<void> {
  const { tx } = context;
  const find = async () => {
    const [entry] = await loadWorkedTime(tx, {
      timeEntryId: input.timeEntryId,
    });
    const before = await standingRows(tx, "time_entry", [input.timeEntryId]);
    return { entry, before };
  };
  const first = await find();
  const orders = await lockCostOrders(tx, [
    ...(first.entry ? [first.entry.workOrderId] : []),
    ...first.before.map((row) => row.workOrderId),
  ]);
  if (orders.size === 0) return;
  // Again, now that nobody else can post on these orders.
  const { entry, before } = await find();
  // Moved to another operation, started again or taken off production: the
  // old rows go, and what else was worked there shares the overhead again.
  const moved = before.filter((row) => row.operationId !== entry?.operationId);
  await writeReversals(tx, moved, input.userId);
  const changed = await syncTimeCosts(tx, {
    orders,
    entryId: entry?.id,
    operationIds: new Set([
      ...(entry ? [entry.operationId] : []),
      ...moved.flatMap((row) => row.operationId ?? []),
    ]),
    userId: input.userId,
  });
  if (!changed && moved.length === 0) return;
  for (const order of orders.values()) {
    await settleIfFinished(tx, order, input.userId);
  }
  announceCosts(context, orders.values());
}

/** What the order was charged for each item, returns taken off. */
async function chargedMaterial(tx: Transaction, orderId: string) {
  const rows = await tx
    .select({
      itemId: workOrderCostTable.itemId,
      quantity: sql<string>`coalesce(sum(${workOrderCostTable.quantity}), 0)`,
      amount: sql<string>`coalesce(sum(${workOrderCostTable.amount}), 0)`,
    })
    .from(workOrderCostTable)
    .where(
      and(
        eq(workOrderCostTable.workOrderId, orderId),
        eq(workOrderCostTable.kind, "material"),
      ),
    )
    .groupBy(workOrderCostTable.itemId);
  const charged = new Map<string, { quantity: string; amount: string }>();
  for (const { itemId, quantity, amount } of rows) {
    if (itemId) charged.set(itemId, { quantity, amount });
  }
  return charged;
}

/**
 * Material issued to (or returned from) the order. An issue costs what the
 * item costs now. A return gives back what the order was charged for it on
 * average, so returning everything leaves nothing behind.
 */
export async function postMaterialCost(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string | null;
    entryDate: string;
    lines: {
      documentLineId: string;
      itemId: string;
      operationId: string | null;
      /** In the item's unit; negative for a return. */
      quantity: string;
    }[];
  },
): Promise<void> {
  const { tx } = context;
  const { order } = input;
  if (input.lines.length === 0) return;
  const currency = await orderCurrency(tx, order);
  const costs = await itemCostsIn(
    tx,
    order.workspaceId,
    input.lines.map((line) => line.itemId),
    currency,
  );
  const charged = await chargedMaterial(tx, order.id);
  // With first-in-first-out on, an issue costs the layers it took.
  const fifo = await fifoCostsOfLines(
    tx,
    order.workspaceId,
    input.lines.map((line) => line.documentLineId),
    currency,
  );
  const rows: NewCost[] = [];
  for (const line of input.lines) {
    const held = charged.get(line.itemId) ?? { quantity: "0", amount: "0" };
    let { quantity } = line;
    let unitCost = fifo.get(line.documentLineId) ?? costs.get(line.itemId);
    let amount: string;
    if (compareDecimal(quantity, "0") < 0) {
      // Only what was priced on the way out can come back off the cost.
      if (compareDecimal(held.quantity, "0") <= 0) continue;
      quantity = negate(minDecimal(negate(quantity), held.quantity));
      unitCost = divideDecimal(held.amount, held.quantity);
      amount = isZero(addDecimal(held.quantity, quantity), 6)
        ? negate(held.amount, AMOUNT_SCALE)
        : quantityAmount(quantity, unitCost);
      // The stock gets back exactly what comes off the order.
      await setReturnLayerCost(tx, {
        workspaceId: order.workspaceId,
        itemId: line.itemId,
        documentLineId: line.documentLineId,
        quantity: negate(line.quantity),
        credited: negate(quantity),
        unitCost,
        currency,
      });
    } else {
      if (unitCost === undefined) continue;
      amount = quantityAmount(quantity, unitCost);
    }
    charged.set(line.itemId, {
      quantity: addDecimal(held.quantity, quantity),
      amount: addDecimal(held.amount, amount),
    });
    rows.push({
      operationId: line.operationId,
      kind: "material",
      entryDate: input.entryDate,
      amount,
      quantity,
      unitCost,
      itemId: line.itemId,
      sourceType: "document_line",
      sourceId: line.documentLineId,
      createdBy: input.userId,
    });
  }
  await insertCosts(tx, order, currency, rows);
  await settleIfFinished(tx, order, input.userId);
}

/**
 * Outside work a supplier sent back: each receipt line is charged at its
 * purchase line's price for the pieces it booked (outsideAmount), in the
 * order's currency at the exchange rate of the receipt's day. A line already
 * charged is left alone, and without an exchange rate or a price nothing is
 * charged: the order is never charged in two currencies. Voids and
 * corrections take it back through reverseCosts on the document line.
 */
export async function postOutsideCost(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string | null;
    entryDate: string;
    /** The purchase order's currency. */
    currency: string;
    lines: {
      documentLineId: string;
      operationId: string;
      pieces: string;
      lineQuantity: string;
      unitPrice: string;
      setupPrice: string;
      note: string;
    }[];
  },
): Promise<void> {
  const { tx } = context;
  const { order } = input;
  const charged = new Set(
    (
      await standingRows(
        tx,
        "document_line",
        input.lines.map((line) => line.documentLineId),
      )
    ).map((row) => row.sourceId),
  );
  const lines = input.lines.filter(
    (line) =>
      !charged.has(line.documentLineId) && compareDecimal(line.pieces, "0") > 0,
  );
  if (lines.length === 0) return;
  const currency = await orderCurrency(tx, order);
  const rate = await exchangeRateOn(tx, {
    workspaceId: order.workspaceId,
    from: input.currency,
    to: currency,
    date: input.entryDate,
  });
  if (rate === null) return;
  const rows: NewCost[] = [];
  for (const line of lines) {
    const amount = multiplyDecimal(outsideAmount(line), rate, AMOUNT_SCALE);
    if (isZero(amount)) continue;
    rows.push({
      operationId: line.operationId,
      kind: "outside",
      entryDate: input.entryDate,
      amount,
      quantity: line.pieces,
      unitCost: divideDecimal(amount, line.pieces),
      sourceType: "document_line",
      sourceId: line.documentLineId,
      note: line.note,
      exchangeRate: input.currency === currency ? null : rate,
      createdBy: input.userId,
    });
  }
  if (rows.length === 0) return;
  await insertCosts(tx, order, currency, rows);
  await settleIfFinished(tx, order, input.userId);
  announceCosts(context, [order]);
}

/** The order's charges, split the way a receipt needs them. */
async function outputFigures(tx: Transaction, orderId: string) {
  const backflushed = exists(
    tx
      .select({ id: workOrderMaterialTable.id })
      .from(workOrderMaterialTable)
      .where(
        and(
          eq(workOrderMaterialTable.workOrderId, orderId),
          eq(workOrderMaterialTable.itemId, workOrderCostTable.itemId),
          eq(workOrderMaterialTable.consume, "backflush"),
        ),
      ),
  );
  const movedOut = sql`${workOrderCostTable.kind} in ('output', 'variance', 'write_off')`;
  const [row] = await tx
    .select({
      charged: sql<string>`coalesce(sum(${workOrderCostTable.amount}) filter (where not (${movedOut})), 0)`,
      backflushed: sql<string>`coalesce(sum(${workOrderCostTable.amount}) filter (where ${workOrderCostTable.kind} = 'material' and ${backflushed}), 0)`,
      moved: sql<string>`coalesce(-sum(${workOrderCostTable.amount}) filter (where ${movedOut}), 0)`,
      received: sql<string>`coalesce(sum(${workOrderCostTable.quantity}) filter (where ${workOrderCostTable.kind} = 'output'), 0)`,
    })
    .from(workOrderCostTable)
    .where(eq(workOrderCostTable.workOrderId, orderId));
  return row ?? { charged: "0", backflushed: "0", moved: "0", received: "0" };
}

/** Whether the line's document wrote stock, so on hand includes it. */
async function isInStock(tx: Transaction, documentLineId: string) {
  const [row] = await tx
    .select({ stockPosted: inventoryDocumentTable.stockPosted })
    .from(inventoryDocumentLineTable)
    .innerJoin(
      inventoryDocumentTable,
      eq(inventoryDocumentTable.id, inventoryDocumentLineTable.documentId),
    )
    .where(eq(inventoryDocumentLineTable.id, documentLineId))
    .limit(1);
  return row?.stockPosted ?? false;
}

/**
 * Moves the received pieces' share of the order's cost to stock and averages
 * it into the item's cost (item-cost/service.ts does the writing there). Call
 * it after the receipt is in stock and its backflushed material is charged.
 */
export async function postOutputCost(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string | null;
    entryDate: string;
    documentLineId: string;
    quantity: string;
    /** The last receipt: what is left goes with it. */
    final: boolean;
  },
): Promise<void> {
  const { tx } = context;
  const { order } = input;
  if (compareDecimal(input.quantity, "0") <= 0) return;
  const figures = await outputFigures(tx, order.id);
  const received = addDecimal(figures.received, input.quantity);
  const [now] = await tx
    .select({ completed: workOrderTable.completedQuantity })
    .from(workOrderTable)
    .where(eq(workOrderTable.id, order.id));
  // The work is over, but finished pieces still wait to be received: they
  // take their part of what is left.
  const waiting = compareDecimal(now?.completed ?? "0", received) > 0;
  const amount = receivedShare({
    ...figures,
    received,
    wanted: input.final && now && waiting ? now.completed : order.quantity,
    final: input.final && !waiting,
  });
  const unitCost = divideDecimal(amount, input.quantity);
  const currency = await orderCurrency(tx, order);
  // Written at zero too: the next receipt's share counts these pieces.
  await insertCosts(tx, order, currency, [
    {
      kind: "output",
      entryDate: input.entryDate,
      amount: negate(amount, AMOUNT_SCALE),
      quantity: input.quantity,
      unitCost,
      itemId: order.itemId,
      sourceType: "document_line",
      sourceId: input.documentLineId,
      createdBy: input.userId,
    },
  ]);
  // Nothing on the order is priced: that is not a cost of zero.
  if (isZero(amount)) return;
  await recordProductionCost(context, {
    workspaceId: order.workspaceId,
    userId: input.userId,
    itemId: order.itemId,
    unitCost,
    currency,
    sourceId: order.id,
    receiptKey: input.documentLineId,
    stocked: (await isInStock(tx, input.documentLineId))
      ? input.quantity
      : null,
  });
}

/**
 * Takes back what these sources posted (a void, a correction, a delete). Call
 * it before a receipt's stock moves back: finished goods taken back also come
 * out of the item's average cost.
 */
export async function reverseCosts(
  context: PostingContext,
  input: {
    workspaceId: string;
    userId: string | null;
    sourceType: WorkOrderCostSource;
    sourceIds: readonly string[];
    /** A part of it, for a line corrected down; left out: all. */
    share?: { quantity: string; of: string };
  },
): Promise<void> {
  const { tx } = context;
  const find = async () =>
    (await standingRows(tx, input.sourceType, input.sourceIds)).filter(
      (row) => row.workspaceId === input.workspaceId,
    );
  const orders = await lockCostOrders(
    tx,
    (await find()).map((row) => row.workOrderId),
  );
  if (orders.size === 0) return;
  const rows = await find();
  if (rows.length === 0) return;
  await writeReversals(tx, rows, input.userId);

  const { share } = input;
  const partly =
    share !== undefined && compareDecimal(share.quantity, share.of) < 0;
  /** What is taken back of a value: all of it, or the corrected part. */
  const taken = (value: string, scale?: number) =>
    partly
      ? divideDecimal(
          multiplyDecimal(value, share.quantity, 12),
          share.of,
          scale,
        )
      : value;
  if (partly) {
    // A row is reversed whole, then what still stands of it is posted again.
    await tx.insert(workOrderCostTable).values(
      rows.map(({ createdAt: _at, ...row }) => ({
        ...row,
        id: createId(),
        amount: addDecimal(
          row.amount,
          negate(taken(row.amount, AMOUNT_SCALE), AMOUNT_SCALE),
          AMOUNT_SCALE,
        ),
        quantity:
          row.quantity === null
            ? null
            : addDecimal(row.quantity, negate(taken(row.quantity))),
        createdBy: input.userId,
      })),
    );
  }

  for (const row of rows) {
    if (row.kind !== "output" || !row.itemId || !row.sourceId) continue;
    if (!row.quantity || !row.unitCost || isZero(row.amount)) continue;
    if (!(await isInStock(tx, row.sourceId))) continue;
    await takeBackReceiptCost(context, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      itemId: row.itemId,
      unitCost: row.unitCost,
      currency: row.currency,
      source: "production",
      sourceId: row.workOrderId,
      receiptKey: row.sourceId,
      stocked: taken(row.quantity),
    });
  }

  if (input.sourceType === "time_entry") {
    await syncTimeCosts(tx, {
      orders,
      operationIds: new Set(rows.flatMap((row) => row.operationId ?? [])),
      gone: new Set(input.sourceIds),
      userId: input.userId,
    });
  }
  for (const order of orders.values()) {
    await settleIfFinished(tx, order, input.userId);
  }
  announceCosts(context, orders.values());
}

/** Freezes what the order should cost, at release. */
export async function freezeEstimate(
  { tx }: PostingContext,
  order: WorkOrderRow,
): Promise<void> {
  await writeEstimate(tx, order);
}

/** Writes what is left as the order's variance, at close. */
export async function settleOnClose(
  { tx }: PostingContext,
  input: { order: WorkOrderRow; userId: string; entryDate: string },
): Promise<void> {
  await writeRest(tx, { ...input, kind: "variance" });
}

/** Writes what is left off, when an order is cancelled. */
export async function writeOffOnCancel(
  { tx }: PostingContext,
  input: { order: WorkOrderRow; userId: string; entryDate: string },
): Promise<void> {
  await writeRest(tx, { ...input, kind: "write_off" });
}

/**
 * A warning when cancelling writes cost off. Its text names no amount: the
 * person may not see costs.
 */
export async function writeOffProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  if (isZero(await workInProgress(executor, order.id))) return [];
  return [
    {
      code: "cost_written_off",
      severity: "warn",
      message:
        "This order already has costs. Cancelling it writes them off as a loss.",
      target: { type: WORK_ORDER_RECORD_TYPE, id: order.id },
    },
  ];
}

/** Why the production record keeps the order open, by the settings. */
export async function recordCloseProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  const [settings] = await executor
    .select({ required: productionSettingsTable.requireRecordReview })
    .from(productionSettingsTable)
    .where(eq(productionSettingsTable.workspaceId, order.workspaceId))
    .limit(1);
  if (!settings?.required) return [];
  const problem = (code: string, message: string): PostingProblem[] => [
    {
      code,
      severity: "block",
      message,
      target: { type: WORK_ORDER_RECORD_TYPE, id: order.id },
    },
  ];
  const state = await recordState(executor, order);
  if (!state) {
    return problem(
      "record_missing",
      "The order needs a confirmed production record before it can close.",
    );
  }
  if (state.status !== "confirmed") {
    return problem(
      "record_not_confirmed",
      "The production record is not confirmed yet.",
    );
  }
  if (!state.current) {
    return problem(
      "record_out_of_date",
      "The order changed after its production record was confirmed. Save a new version and confirm it.",
    );
  }
  return [];
}
