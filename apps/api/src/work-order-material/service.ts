import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { eq } from "drizzle-orm";
import { workOrderMaterialTable } from "../database/schema";
import { type Executor, loadStockItems } from "../inventory/catalog";
import type { LotQuantity } from "../lot/service";
import type { PostingContext, PostingProblem } from "../utils/posting";
import { materialFor, plannedPieces } from "../work-order/quantities";
import type { WorkOrderRow } from "../work-order/service";
import { loadMaterials, spoiledParts, writesStock } from "./common";
import "./document-source";
import { postOutput } from "./output";
import { shortageProblems } from "./shortage";
import { ensureUnits, unitProblems } from "./units";

// Material into an order and finished goods out of it. The only writer of
// work_order_material.issued_quantity and work_order.received_quantity, and
// the only caller of postSourceDocument for work orders. With the Inventory
// app off it keeps the quantities and writes no stock.

/**
 * Required quantities again after the order's quantity or allowance changed.
 * The order is locked by the caller.
 */
export async function recalculateRequirements(
  context: PostingContext,
  order: WorkOrderRow,
): Promise<void> {
  const { tx } = context;
  const materials = await loadMaterials(tx, order.id);
  const items = await loadStockItems(
    tx,
    order.workspaceId,
    materials.map((material) => material.itemId),
  );
  const pieces = plannedPieces(order);
  const spoiled = await spoiledParts(tx, order.id);
  for (const material of [...materials].sort((a, b) =>
    a.id < b.id ? -1 : 1,
  )) {
    const required = addDecimal(
      materialFor(
        material,
        pieces,
        items.get(material.itemId)?.unitDecimals ?? 6,
      ),
      spoiled.get(material.id) ?? "0",
    );
    if (compareDecimal(required, material.requiredQuantity) === 0) continue;
    await tx
      .update(workOrderMaterialTable)
      .set({ requiredQuantity: required, updatedAt: new Date() })
      .where(eq(workOrderMaterialTable.id, material.id));
  }
  // A released order that grew needs more serial numbers.
  if (order.status !== "draft") await ensureUnits(context, order);
}

/** Material that isn't there: warnings for the release check. */
export async function materialReleaseProblems(
  executor: Executor,
  order: WorkOrderRow,
): Promise<PostingProblem[]> {
  const problems = await unitProblems(executor, order);
  if (!order.siteId && (await writesStock(order))) {
    problems.push({
      code: "site_missing",
      severity: "block",
      message:
        "Choose a site first: material is taken from it and finished goods go to it.",
    });
  }
  return [...problems, ...(await shortageProblems(executor, order))];
}

/**
 * Makes the serial numbers or the batch of a tracked item, inside the
 * release posting. Calling it again only adds what is missing.
 */
export function prepareRelease(
  context: PostingContext,
  order: WorkOrderRow,
  userId: string | null = null,
): Promise<void> {
  return ensureUnits(context, order, userId);
}

/**
 * Takes finished goods into stock and backflushes the material of that many
 * pieces, in one posting. `quantity` left out: everything completed and not
 * received yet (zero does nothing). Finishing the last operation, "Receive
 * finished goods" and completing the order all come here. The order is
 * locked by the caller; its quantities are read again here.
 */
export function receiveOutput(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string;
    postingDate: string;
    quantity?: string;
    binId?: string | null;
    lots?: LotQuantity[];
    acknowledgedWarnings?: readonly string[];
  },
): Promise<{ documentId: string | null; quantity: string }> {
  return postOutput(context, input);
}

/** Material still out on the order: what cancelling has to deal with. */
export async function materialOnOrder(
  executor: Executor,
  orderId: string,
): Promise<{ materialId: string; itemId: string; quantity: string }[]> {
  return (await loadMaterials(executor, orderId)).flatMap((material) =>
    compareDecimal(material.issuedQuantity, "0") > 0
      ? [
          {
            materialId: material.id,
            itemId: material.itemId,
            quantity: roundDecimal(material.issuedQuantity),
          },
        ]
      : [],
  );
}

/**
 * Materials with less issued than the finished pieces used, loss left out.
 * Closing such an order leaves its stock too high and its cost too low.
 * Nothing to say while stock is not kept.
 */
export async function materialNotIssued(
  executor: Executor,
  order: WorkOrderRow,
): Promise<number> {
  if (!(await writesStock(order))) return 0;
  const materials = await loadMaterials(executor, order.id);
  return materials.filter(
    (material) =>
      compareDecimal(
        material.issuedQuantity,
        multiplyDecimal(material.quantityPer, order.completedQuantity),
      ) < 0,
  ).length;
}
