import {
  addDecimal,
  compareDecimal,
  fitsQuantityColumn,
  isDecimalString,
  roundDecimal,
} from "@margaya/apps";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  workOrderMaterialTable,
  workOrderOperationTable,
  workOrderTable,
} from "../database/schema";
import {
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { postSourceDocument } from "../inventory-document/post-source";
import type { LotQuantity } from "../lot/service";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { scrappedPast } from "../production-floor/progress";
import { loadOrderOperations } from "../production-floor/reports";
import { assertQuantityFitsUnit } from "../unit/service";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { materialFor, plannedPieces } from "../work-order/quantities";
import type { WorkOrderRow } from "../work-order/service";
import { loadProductionSettings } from "../work-order/settings";
import { postOutputCost } from "../work-order-cost/ledger";
import { remaining, smaller } from "./allocation";
import {
  announceOrder,
  assertMovable,
  currentQuantities,
  isTracked,
  loadMaterials,
  lockMaterials,
  type MaterialRow,
  orderHistory,
  siteOf,
  spoiledParts,
  writesStock,
} from "./common";
import { receivedLots, settleMadeExpiry } from "./expiry";
import { type MaterialMoveLine, moveMaterial } from "./moves";
import { takenWithReceipt } from "./stock";
import { completeUnits, ensureReceivedUnits, outputLots } from "./units";

// Finished goods into stock, and the material their pieces used.

export type ReceiveOutputInput = {
  order: WorkOrderRow;
  userId: string;
  postingDate: string;
  quantity?: string;
  binId?: string | null;
  lots?: LotQuantity[];
  acknowledgedWarnings?: readonly string[];
};

const decimalsOf = (
  items: ReadonlyMap<string, StockItem>,
  material: MaterialRow,
) => items.get(material.itemId)?.unitDecimals ?? 6;

/** What was used of a material: for a number of pieces, or worked out. */
type Used = string | ((material: MaterialRow, unitDecimals: number) => string);
const usedOf = (used: Used, material: MaterialRow, unitDecimals: number) =>
  typeof used === "string"
    ? materialFor(material, used, unitDecimals)
    : used(material, unitDecimals);

/**
 * What the backflush lines lack of the material that was used. A line
 * someone issued by hand already takes only the difference.
 */
export function backflushLines(
  materials: readonly MaterialRow[],
  items: ReadonlyMap<string, StockItem>,
  used: Used,
): MaterialMoveLine[] {
  return materials.flatMap((material) => {
    if (material.consume !== "backflush") return [];
    const quantity = remaining(
      usedOf(used, material, decimalsOf(items, material)),
      material.issuedQuantity,
    );
    return compareDecimal(quantity, "0") > 0
      ? [{ materialId: material.id, quantity }]
      : [];
  });
}

/**
 * What the order used of a material once `received` pieces are in stock:
 * theirs and, unless the settings say otherwise, that of the scrapped pieces
 * that got as far as its operation (one lost before it never used any). Parts
 * spoiled at an operation are used up on top.
 */
export async function materialUsed(
  context: Pick<PostingContext, "tx">,
  order: Pick<WorkOrderRow, "id" | "workspaceId">,
  received: string,
): Promise<Exclude<Used, string>> {
  const { tx } = context;
  const settings = await loadProductionSettings(tx, order.workspaceId);
  const { operations, links } = await loadOrderOperations(tx, order.id);
  const spoiled = await spoiledParts(tx, order.id);
  return (material, unitDecimals) => {
    const pieces = settings.backflushScrap
      ? addDecimal(
          received,
          scrappedPast(operations, links, material.operationId),
        )
      : received;
    return addDecimal(
      materialFor(material, pieces, unitDecimals),
      spoiled.get(material.id) ?? "0",
    );
  };
}

type Taking = { order: WorkOrderRow; userId: string; postingDate: string };

/** Takes the automatic material of pieces scrapped since. */
export async function backflushScrapped(
  context: PostingContext,
  input: Taking,
): Promise<void> {
  const settings = await loadProductionSettings(
    context.tx,
    input.order.workspaceId,
  );
  if (settings.backflushScrap) await backflushUsed(context, input);
}

/**
 * Takes the automatic material that was used and is not on the order yet, so
 * a repeat or a replay takes nothing twice. Stock that refuses (none in the
 * bin) never refuses what somebody reported: the next receipt takes it with
 * its own checks.
 */
export async function backflushUsed(
  context: PostingContext,
  input: Taking,
): Promise<void> {
  const { order, userId } = input;
  const steps: (() => unknown)[] = [];
  try {
    await context.tx.transaction(async (tx) => {
      const inner: PostingContext = {
        tx,
        afterCommit: (step) => void steps.push(step),
      };
      const counters = await currentQuantities(tx, order.id);
      const materials = await loadMaterials(tx, order.id);
      if (!materials.some((material) => material.consume === "backflush")) {
        return;
      }
      const postStock = await writesStock(order);
      const items = await loadStockItems(
        tx,
        order.workspaceId,
        materials.map((material) => material.itemId),
      );
      await moveMaterial(inner, {
        order,
        userId,
        direction: "out",
        postingDate: input.postingDate,
        lines: backflushLines(
          materials.filter(
            (material) => !postStock || !isTracked(items.get(material.itemId)),
          ),
          items,
          await materialUsed(inner, order, counters.received),
        ),
        automatic: true,
        history: "material_backflushed",
      });
    });
  } catch (error) {
    if (error instanceof HTTPException && error.status < 500) return;
    throw error;
  }
  for (const step of steps) context.afterCommit(step);
}

/** Batch and serial material nobody issued for these pieces yet. */
function untracedProblems(
  materials: readonly MaterialRow[],
  items: ReadonlyMap<string, StockItem>,
  used: Used,
): PostingProblem[] {
  return materials.flatMap((material): PostingProblem[] => {
    const item = items.get(material.itemId);
    if (!item || !isTracked(item)) return [];
    const missing = remaining(
      usedOf(used, material, item.unitDecimals),
      material.issuedQuantity,
    );
    if (compareDecimal(missing, "0") === 0) return [];
    const label = stockItemLabel(item);
    return [
      {
        code: "tracked_material_missing",
        severity: "warn",
        message: `${label}: ${missing} ${item.unitCode} used by these pieces has no batch or serial number yet. Issue it to keep them traceable.`,
        values: { item: label, missing, unit: item.unitCode },
        target: { type: "work_order_material", id: material.id },
      },
    ];
  });
}

async function hasOpenOperations(context: PostingContext, orderId: string) {
  const [row] = await context.tx
    .select({ id: workOrderOperationTable.id })
    .from(workOrderOperationTable)
    .where(
      and(
        eq(workOrderOperationTable.workOrderId, orderId),
        notInArray(workOrderOperationTable.status, ["done", "cancelled"]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** The body of `receiveOutput` in service.ts. */
export async function postOutput(
  context: PostingContext,
  input: ReceiveOutputInput,
): Promise<{ documentId: string | null; quantity: string }> {
  const { order, userId, postingDate } = input;
  const { tx } = context;
  const counters = await currentQuantities(tx, order.id);
  const waiting = remaining(counters.completed, counters.received);
  if (
    input.quantity !== undefined &&
    (!isDecimalString(input.quantity) ||
      !fitsQuantityColumn(input.quantity) ||
      compareDecimal(input.quantity, "0") <= 0)
  ) {
    throw new HTTPException(400, { message: "quantity: a number above zero" });
  }
  const quantity = roundDecimal(input.quantity ?? waiting);
  if (compareDecimal(quantity, "0") === 0) {
    return { documentId: null, quantity: "0" };
  }
  assertMovable(order);
  const postStock = await writesStock(order);
  const siteId = siteOf(order, postStock);
  const materials = await loadMaterials(tx, order.id);
  const items = await loadStockItems(tx, order.workspaceId, [
    order.itemId,
    ...materials.map((material) => material.itemId),
  ]);
  const item = items.get(order.itemId);
  if (!item) throw new HTTPException(400, { message: "Item not found" });
  assertQuantityFitsUnit(quantity, {
    code: item.unitCode,
    decimals: item.unitDecimals,
  });

  const total = addDecimal(counters.received, quantity);
  const used = await materialUsed(context, order, total);
  const problems: PostingProblem[] = [];
  if (compareDecimal(quantity, waiting) > 0) {
    problems.push({
      code: "more_than_completed",
      severity: "block",
      message: `${waiting} ${item.unitCode} is finished and not received yet. Report the good pieces first.`,
      values: { waiting, quantity, unit: item.unitCode },
      target: { type: WORK_ORDER_RECORD_TYPE, id: order.id },
    });
  }
  if (postStock) problems.push(...untracedProblems(materials, items, used));

  const lots =
    postStock && isTracked(item) && problems.every((p) => p.severity === "warn")
      ? input.lots?.length
        ? input.lots
        : await outputLots(context, order, item, quantity, userId)
      : undefined;
  // Lots in stock before keep their dates (expiry.ts).
  const receivedBefore = lots ? await receivedLots(context, order) : null;
  const receipt = await postSourceDocument(context, {
    workspaceId: order.workspaceId,
    userId,
    kind: "receipt",
    siteId,
    postingDate,
    source: { type: WORK_ORDER_RECORD_TYPE, id: order.id },
    lines: [
      {
        itemId: item.id,
        quantity,
        binId: postStock ? (input.binId ?? order.outputBinId) : null,
        sourceLineId: order.id,
        lots,
      },
    ],
    postStock,
    problems,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });
  await tx
    .update(workOrderTable)
    .set({ receivedQuantity: total, updatedAt: new Date() })
    .where(eq(workOrderTable.id, order.id));
  const [line] = receipt.lines;
  await completeUnits(
    context,
    order,
    (line?.lots ?? []).map((lot) => lot.lotId),
  );
  if (!postStock) await ensureReceivedUnits(context, order, total, userId);
  if (receivedBefore) {
    await settleMadeExpiry(context, {
      order,
      lotIds: (line?.lots ?? []).map((lot) => lot.lotId),
      receivedOn: postingDate,
      receivedBefore,
      userId,
    });
  }
  await orderHistory(tx, order, "output_received", userId, {
    document: receipt.number,
    quantity,
    unit: item.unitCode,
  });

  // Material first, so the pieces carry its cost with them.
  await moveMaterial(context, {
    order,
    userId,
    direction: "out",
    postingDate,
    // Without a stock ledger there are no lots to ask for.
    lines: backflushLines(
      materials.filter(
        (material) => !postStock || !isTracked(items.get(material.itemId)),
      ),
      items,
      used,
    ),
    reference: receipt.number,
    automatic: true,
    acknowledgedWarnings: input.acknowledgedWarnings,
    history: "material_backflushed",
  });
  if (line) {
    await postOutputCost(context, {
      order,
      userId,
      entryDate: postingDate,
      documentLineId: line.id,
      quantity,
      final:
        compareDecimal(total, plannedPieces(order)) >= 0 ||
        !(await hasOpenOperations(context, order.id)),
    });
  }
  announceOrder(context, order);
  return { documentId: receipt.documentId, quantity };
}

/**
 * A receipt was voided or corrected down: the pieces are no longer received,
 * and what its own backflush took for them goes back where it came from.
 */
export async function takeBackOutput(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string;
    postingDate: string;
    receiptNumber: string;
    quantity: string;
  },
): Promise<void> {
  const { order, userId, quantity } = input;
  const { tx } = context;
  const { received } = await currentQuantities(tx, order.id);
  const after = remaining(received, quantity);
  // What scrapped pieces used stays used: only the received ones give back.
  const keeps = await materialUsed(context, order, after);
  await tx
    .update(workOrderTable)
    .set({ receivedQuantity: after, updatedAt: new Date() })
    .where(eq(workOrderTable.id, order.id));
  await orderHistory(tx, order, "output_taken_back", userId, {
    document: input.receiptNumber,
    quantity,
  });
  const taken = await takenWithReceipt(tx, {
    workspaceId: order.workspaceId,
    orderId: order.id,
    receiptNumber: input.receiptNumber,
  });
  const materials = await lockMaterials(tx, order.id, [...taken.keys()]);
  const items = await loadStockItems(
    tx,
    order.workspaceId,
    [...materials.values()].map((material) => material.itemId),
  );
  const lines: MaterialMoveLine[] = [];
  for (const [materialId, net] of taken) {
    const material = materials.get(materialId);
    if (!material) continue;
    // Never below what the pieces still received took.
    const surplus = remaining(
      material.issuedQuantity,
      keeps(material, decimalsOf(items, material)),
    );
    const back = smaller(smaller(net, surplus), material.issuedQuantity);
    if (compareDecimal(back, "0") > 0)
      lines.push({ materialId, quantity: back });
  }
  await moveMaterial(context, {
    order,
    userId,
    direction: "in",
    postingDate: input.postingDate,
    lines,
    reference: input.receiptNumber,
    history: "material_returned",
  });
  announceOrder(context, order);
}

/** An issue or a return was voided or corrected down. */
export async function takeBackMove(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string;
    documentNumber: string;
    /** Signed: what comes off the issued quantity of each material. */
    quantities: ReadonlyMap<string, string>;
  },
): Promise<void> {
  const { order } = input;
  const { tx } = context;
  const rows = await tx
    .select()
    .from(workOrderMaterialTable)
    .where(
      and(
        eq(workOrderMaterialTable.workOrderId, order.id),
        inArray(workOrderMaterialTable.id, [...input.quantities.keys()]),
      ),
    )
    .orderBy(workOrderMaterialTable.id)
    .for("update");
  for (const material of rows) {
    const off = input.quantities.get(material.id) ?? "0";
    const left = compareDecimal(material.issuedQuantity, off);
    if (left < 0) {
      throw new HTTPException(409, {
        message:
          "Some of this material was returned from the order since. Void the return first.",
      });
    }
    await tx
      .update(workOrderMaterialTable)
      .set({
        issuedQuantity: sql`${workOrderMaterialTable.issuedQuantity} - ${off}::numeric`,
        updatedAt: new Date(),
      })
      .where(eq(workOrderMaterialTable.id, material.id));
  }
  await orderHistory(tx, order, "material_move_taken_back", input.userId, {
    document: input.documentNumber,
  });
  announceOrder(context, order);
}
