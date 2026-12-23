import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  fitsQuantityColumn,
  isDecimalString,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { and, asc, eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  itemFormulaOutputTable,
  itemFormulaTable,
  itemTable,
  type ProcessOutputKind,
  unitTable,
  workOrderOutputTable,
  workOrderTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { loadStockItems, stockItemLabel } from "../inventory/catalog";
import { postSourceDocument } from "../inventory-document/post-source";
import type { ItemRow } from "../item/items";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { assertQuantityFitsUnit } from "../unit/service";
import type { PostingContext, Transaction } from "../utils/posting";
import { onOrder, orderHistory } from "../work-order/action";
import type { WorkOrderRow } from "../work-order/service";
import {
  announceOrder,
  assertMovable,
  siteOf,
  writesStock,
} from "../work-order-material/common";
import { methodForEngine } from "./family";
import { CONFIGURATOR_EVENTS } from "./types";

// Process manufacturing, kept small. A formula item makes in batches: the
// batch size scales its make method (whose lines stay per one unit, so
// planning and costs read them as usual) and names what else a batch gives,
// co-products and by-products. A work order of a formula item copies those
// outputs per piece and receives each into stock on its own, through the
// same stock documents as its main output. They carry no cost: splitting a
// batch's cost over co-products is not done here.

type Executor = Pick<typeof db, "select">;

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

function positive(value: string, field: string) {
  if (
    !isDecimalString(value) ||
    value.startsWith("-") ||
    !fitsQuantityColumn(value) ||
    compareDecimal(value, "0") <= 0
  ) {
    bad(`${field}: a number above zero`);
  }
  return roundDecimal(value);
}

export async function loadFormula(executor: Executor, itemId: string) {
  const [row] = await executor
    .select()
    .from(itemFormulaTable)
    .where(eq(itemFormulaTable.itemId, itemId))
    .limit(1);
  return row ?? null;
}

async function outputsOf(executor: Executor, itemId: string) {
  return executor
    .select({
      id: itemFormulaOutputTable.id,
      itemId: itemFormulaOutputTable.outputItemId,
      number: itemTable.number,
      name: itemTable.name,
      unitCode: unitTable.code,
      kind: itemFormulaOutputTable.kind,
      quantity: itemFormulaOutputTable.quantity,
    })
    .from(itemFormulaOutputTable)
    .innerJoin(itemTable, eq(itemTable.id, itemFormulaOutputTable.outputItemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(eq(itemFormulaOutputTable.itemId, itemId))
    .orderBy(
      asc(itemFormulaOutputTable.position),
      asc(itemFormulaOutputTable.id),
    );
}

/**
 * The formula of an item for `quantity` units (one batch when left out):
 * the ingredients of its active method and the outputs, scaled.
 */
export async function formulaView(item: ItemRow, quantity?: string) {
  const formula = await loadFormula(db, item.id);
  if (!formula) return { formula: null };
  const wanted = quantity ? positive(quantity, "quantity") : formula.batchSize;
  const batches = divideDecimal(wanted, formula.batchSize, 6);
  const method = await methodForEngine(db, item.id);
  const outputs = await outputsOf(db, item.id);
  return {
    formula: {
      batchSize: roundDecimal(formula.batchSize),
      quantity: roundDecimal(wanted),
      batches: roundDecimal(batches),
      ingredients: (method?.lines ?? []).map((line) => ({
        itemId: line.componentItemId,
        number: line.number,
        name: line.name,
        unitCode: line.unitCode,
        perBatch: roundDecimal(
          multiplyDecimal(line.quantity, formula.batchSize),
        ),
        quantity: roundDecimal(multiplyDecimal(line.quantity, wanted)),
      })),
      outputs: outputs.map((output) => ({
        id: output.id,
        itemId: output.itemId,
        number: output.number,
        name: output.name,
        unitCode: output.unitCode,
        kind: output.kind,
        perBatch: roundDecimal(output.quantity),
        quantity: roundDecimal(multiplyDecimal(output.quantity, batches)),
      })),
      methodVersion: method?.method.version ?? null,
    },
  };
}

async function formulaChanged(item: ItemRow, userId: string) {
  await publishEvent(CONFIGURATOR_EVENTS.formulaChanged, {
    workspaceId: item.workspaceId,
    itemId: item.id,
    userId,
  });
}

/** Makes the item a formula with this batch size, or changes the size. */
export async function setFormula(
  item: ItemRow,
  userId: string,
  batchSize: string,
) {
  if (item.supply !== "make" || item.kind === "service") {
    throw new HTTPException(422, {
      message: "Only an item that is made (supply Make) can have a formula",
    });
  }
  const size = positive(batchSize, "batchSize");
  await db
    .insert(itemFormulaTable)
    .values({
      itemId: item.id,
      workspaceId: item.workspaceId,
      batchSize: size,
      updatedBy: userId,
    })
    .onConflictDoUpdate({
      target: itemFormulaTable.itemId,
      set: { batchSize: size, updatedBy: userId, updatedAt: new Date() },
    });
  await formulaChanged(item, userId);
}

/** Back to a plain item: the batch size and its outputs go. */
export async function clearFormula(item: ItemRow, userId: string) {
  await db.delete(itemFormulaTable).where(eq(itemFormulaTable.itemId, item.id));
  await formulaChanged(item, userId);
}

export async function saveFormulaOutput(
  item: ItemRow,
  userId: string,
  input: { outputItemId: string; kind: ProcessOutputKind; quantity: string },
) {
  if (!(await loadFormula(db, item.id))) {
    throw new HTTPException(409, {
      message: "Give the item a batch size first",
    });
  }
  if (input.outputItemId === item.id) {
    bad("outputItemId: the formula's own item is its main output");
  }
  const quantity = positive(input.quantity, "quantity");
  const [output] = await db
    .select({ id: itemTable.id, kind: itemTable.kind })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.id, input.outputItemId),
        eq(itemTable.workspaceId, item.workspaceId),
      ),
    )
    .limit(1);
  if (!output) bad("outputItemId: item not found");
  if (output.kind === "service") bad("outputItemId: a service is never made");
  const [{ n } = { n: 0 }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(itemFormulaOutputTable)
    .where(eq(itemFormulaOutputTable.itemId, item.id));
  await db
    .insert(itemFormulaOutputTable)
    .values({
      workspaceId: item.workspaceId,
      itemId: item.id,
      outputItemId: output.id,
      kind: input.kind,
      quantity,
      position: n,
    })
    .onConflictDoUpdate({
      target: [
        itemFormulaOutputTable.itemId,
        itemFormulaOutputTable.outputItemId,
      ],
      set: { kind: input.kind, quantity },
    });
  await formulaChanged(item, userId);
}

export async function deleteFormulaOutput(
  item: ItemRow,
  userId: string,
  outputId: string,
) {
  const [row] = await db
    .delete(itemFormulaOutputTable)
    .where(
      and(
        eq(itemFormulaOutputTable.id, outputId),
        eq(itemFormulaOutputTable.itemId, item.id),
      ),
    )
    .returning({ id: itemFormulaOutputTable.id });
  if (!row) throw new HTTPException(404, { message: "Output not found" });
  await formulaChanged(item, userId);
}

// --- work orders ------------------------------------------------------------

/**
 * Copies the formula's outputs onto an order, per piece of its item (called
 * by work-order/method-copy.ts whenever a draft gets its method). An order
 * whose outputs were received keeps them.
 */
export async function copyFormulaOutputs(
  tx: Transaction,
  input: { workspaceId: string; workOrderId: string },
) {
  const [order] = await tx
    .select({ itemId: workOrderTable.itemId })
    .from(workOrderTable)
    .where(eq(workOrderTable.id, input.workOrderId))
    .limit(1);
  if (!order) return;
  const [received] = await tx
    .select({ id: workOrderOutputTable.id })
    .from(workOrderOutputTable)
    .where(
      and(
        eq(workOrderOutputTable.workOrderId, input.workOrderId),
        sql`${workOrderOutputTable.receivedQuantity} > 0`,
      ),
    )
    .limit(1);
  if (received) return;
  await tx
    .delete(workOrderOutputTable)
    .where(eq(workOrderOutputTable.workOrderId, input.workOrderId));
  const formula = await loadFormula(tx, order.itemId);
  if (!formula) return;
  const outputs = await tx
    .select()
    .from(itemFormulaOutputTable)
    .where(eq(itemFormulaOutputTable.itemId, order.itemId))
    .orderBy(asc(itemFormulaOutputTable.position));
  if (outputs.length === 0) return;
  await tx.insert(workOrderOutputTable).values(
    outputs.map((output, position) => ({
      workspaceId: input.workspaceId,
      workOrderId: input.workOrderId,
      itemId: output.outputItemId,
      kind: output.kind,
      quantityPer: divideDecimal(output.quantity, formula.batchSize, 12),
      position,
    })),
  );
}

/** What else an order gives, with what is planned and received. */
export async function orderOutputs(
  executor: Executor,
  order: Pick<WorkOrderRow, "id" | "quantity" | "completedQuantity">,
) {
  const rows = await executor
    .select({
      id: workOrderOutputTable.id,
      itemId: workOrderOutputTable.itemId,
      number: itemTable.number,
      name: itemTable.name,
      unitCode: unitTable.code,
      unitDecimals: unitTable.decimals,
      kind: workOrderOutputTable.kind,
      quantityPer: workOrderOutputTable.quantityPer,
      receivedQuantity: workOrderOutputTable.receivedQuantity,
    })
    .from(workOrderOutputTable)
    .innerJoin(itemTable, eq(itemTable.id, workOrderOutputTable.itemId))
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(eq(workOrderOutputTable.workOrderId, order.id))
    .orderBy(asc(workOrderOutputTable.position));
  return rows.map(({ unitDecimals, ...row }) => ({
    ...row,
    quantityPer: roundDecimal(row.quantityPer, 6),
    plannedQuantity: roundDecimal(
      multiplyDecimal(row.quantityPer, order.quantity),
      unitDecimals,
    ),
    // What the pieces finished so far should have given.
    expectedQuantity: roundDecimal(
      multiplyDecimal(row.quantityPer, order.completedQuantity),
      unitDecimals,
    ),
    receivedQuantity: roundDecimal(row.receivedQuantity),
  }));
}

/** Receives a co-product or by-product into stock. */
export async function receiveOrderOutput(input: {
  workspaceId: string;
  orderId: string;
  outputId: string;
  userId: string;
  quantity: string;
  binId?: string | null;
  postingDate: string;
  acknowledgedWarnings?: readonly string[];
}) {
  const quantity = positive(input.quantity, "quantity");
  await onOrder(input, "order_output_receive", async (order, context) => {
    const { tx } = context;
    const [output] = await tx
      .select()
      .from(workOrderOutputTable)
      .where(
        and(
          eq(workOrderOutputTable.id, input.outputId),
          eq(workOrderOutputTable.workOrderId, order.id),
        ),
      )
      .for("update");
    if (!output) throw new HTTPException(404, { message: "Output not found" });
    assertMovable(order);
    const postStock = await writesStock(order);
    const siteId = siteOf(order, postStock);
    const item = (
      await loadStockItems(tx, order.workspaceId, [output.itemId])
    ).get(output.itemId);
    if (!item) bad("Item not found");
    assertQuantityFitsUnit(quantity, {
      code: item.unitCode,
      decimals: item.unitDecimals,
    });
    if (postStock && item.tracking !== "none" && item.tracking !== "quantity") {
      throw new HTTPException(422, {
        message: `${stockItemLabel(item)} is tracked by batch or serial; receive it with its lots from Inventory`,
      });
    }
    const receipt = await postSourceDocument(context, {
      workspaceId: order.workspaceId,
      userId: input.userId,
      kind: "receipt",
      siteId,
      postingDate: input.postingDate,
      source: { type: WORK_ORDER_RECORD_TYPE, id: order.id },
      lines: [
        {
          itemId: item.id,
          quantity,
          binId: postStock ? (input.binId ?? null) : null,
          sourceLineId: output.id,
        },
      ],
      postStock,
      acknowledgedWarnings: input.acknowledgedWarnings,
    });
    await tx
      .update(workOrderOutputTable)
      .set({
        receivedQuantity: addDecimal(output.receivedQuantity, quantity),
        updatedAt: new Date(),
      })
      .where(eq(workOrderOutputTable.id, output.id));
    await orderHistory(context, order, input.userId, "output_received", {
      document: receipt.number,
      item: stockItemLabel(item),
      quantity,
      unit: item.unitCode,
    });
    announceOrder(context, order);
    context.afterCommit(() =>
      publishEvent(CONFIGURATOR_EVENTS.outputReceived, {
        workspaceId: order.workspaceId,
        projectId: order.projectId,
        workOrderId: order.id,
        outputId: output.id,
        userId: input.userId,
      }),
    );
  });
}

/**
 * A voided or corrected receipt line of a co-product or by-product (called
 * by work-order-material/document-source.ts): its quantity is not received
 * any more. True when the line was one of ours.
 */
export async function takeBackOrderOutput(
  context: Pick<PostingContext, "tx">,
  order: Pick<WorkOrderRow, "id">,
  sourceLineId: string,
  quantity: string,
): Promise<boolean> {
  if (sourceLineId === order.id) return false;
  const [output] = await context.tx
    .select()
    .from(workOrderOutputTable)
    .where(
      and(
        eq(workOrderOutputTable.id, sourceLineId),
        eq(workOrderOutputTable.workOrderId, order.id),
      ),
    )
    .for("update");
  if (!output) return false;
  const left = addDecimal(output.receivedQuantity, `-${quantity}`);
  await context.tx
    .update(workOrderOutputTable)
    .set({
      receivedQuantity: left.startsWith("-") ? "0" : left,
      updatedAt: new Date(),
    })
    .where(eq(workOrderOutputTable.id, output.id));
  return true;
}
