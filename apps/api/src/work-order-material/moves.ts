import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  fitsQuantityColumn,
  isDecimalString,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { eq, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { workOrderMaterialTable } from "../database/schema";
import {
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import {
  postSourceDocument,
  type SourceDocumentLine,
} from "../inventory-document/post-source";
import type { LotQuantity } from "../lot/service";
import { WORK_ORDER_RECORD_TYPE } from "../production/types";
import { assertQuantityFitsUnit } from "../unit/service";
import type { PostingContext, PostingProblem } from "../utils/posting";
import type { WorkOrderRow } from "../work-order/service";
import {
  loadProductionSettings,
  type ProductionSettings,
} from "../work-order/settings";
import { postMaterialCost } from "../work-order-cost/ledger";
import { type BinStock, remaining, takeFromBins } from "./allocation";
import {
  announceOrder,
  isTracked,
  lockMaterials,
  type MaterialRow,
  orderHistory,
  siteOf,
  writesStock,
} from "./common";
import { orderMovements, stockByBin } from "./stock";

// Material between stock and a work order. One body for an issue, a return,
// a backflush and what a voided receipt gives back: each is one stock
// document of kind "issue" with the order as its source.

export type MaterialMoveLine = {
  materialId: string;
  /** In the item's own unit. */
  quantity: string;
  /** Left out: the best bin, split over several when one is not enough. */
  binId?: string | null;
  lots?: readonly LotQuantity[];
  /** The lots were scanned, not picked from a list. */
  scanned?: boolean;
  note?: string | null;
};

const target = (material: MaterialRow) => ({
  type: "work_order_material",
  id: material.id,
});

/**
 * More on the order than it needs: the settings' tolerance decides. A piece
 * that was scrapped needs its material a second time, so that much more is
 * asked about, never refused.
 */
export function overIssueProblem(
  material: MaterialRow,
  item: Pick<StockItem, "number" | "revision" | "unitCode">,
  issuing: string,
  settings: Pick<
    ProductionSettings,
    "overIssueTolerancePct" | "overIssueWithin"
  >,
  scrappedPieces = "0",
): PostingProblem | null {
  const total = addDecimal(material.issuedQuantity, issuing);
  const required = roundDecimal(material.requiredQuantity);
  if (compareDecimal(total, required) <= 0) return null;
  const tolerated = addDecimal(
    required,
    divideDecimal(
      multiplyDecimal(required, settings.overIssueTolerancePct),
      "100",
    ),
  );
  const limit = addDecimal(
    tolerated,
    multiplyDecimal(material.quantityPer, scrappedPieces),
  );
  const over = compareDecimal(total, limit) > 0;
  if (
    settings.overIssueWithin === "silent" &&
    compareDecimal(total, tolerated) <= 0
  ) {
    return null;
  }
  const label = stockItemLabel(item);
  return {
    code: "over_issue",
    severity: over ? "block" : "warn",
    message: `${label}: ${total} ${item.unitCode} issued in total, the order needs ${required}.`,
    values: { item: label, total, required, limit, unit: item.unitCode },
    target: target(material),
  };
}

function checkedQuantity(value: string, item: StockItem): string {
  if (
    !isDecimalString(value) ||
    !fitsQuantityColumn(value) ||
    compareDecimal(value, "0") <= 0
  ) {
    throw new HTTPException(400, { message: "quantity: a number above zero" });
  }
  assertQuantityFitsUnit(value, {
    code: item.unitCode,
    decimals: item.unitDecimals,
  });
  return roundDecimal(value);
}

type PlacedLine = SourceDocumentLine & { material: MaterialRow };

/**
 * Says which bin each part of a line leaves. A line that names its bin is
 * left alone. Untracked stock is taken from the material's own bin first,
 * then bins at a work center, then the fullest; each lot from where it is.
 */
async function placeIssue(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    siteId: string;
    lines: readonly (MaterialMoveLine & { quantity: string })[];
    materials: ReadonlyMap<string, MaterialRow>;
    items: ReadonlyMap<string, StockItem>;
  },
): Promise<PlacedLine[]> {
  const { order, siteId, materials } = input;
  const stock = await stockByBin(context.tx, {
    workspaceId: order.workspaceId,
    siteId,
    itemIds: [...input.items.keys()],
  });
  const placed: PlacedLine[] = [];
  for (const line of input.lines) {
    const material = materials.get(line.materialId);
    const item = material && input.items.get(material.itemId);
    if (!material || !item) continue;
    const base = {
      material,
      itemId: item.id,
      sourceLineId: material.id,
      note: line.note ?? null,
      direction: "out" as const,
    };
    if (line.binId || item.tracking === "none" || !line.quantity) {
      placed.push({
        ...base,
        quantity: line.quantity,
        binId: line.binId ?? null,
        lots: line.lots,
      });
      continue;
    }
    const bins = stock.get(item.id) ?? [];
    if (!isTracked(item)) {
      const preferred: BinStock[] = [
        ...bins.filter((bin) => bin.binId === material.binId),
        ...bins.filter((bin) => bin.binId !== material.binId),
      ];
      for (const part of takeFromBins(
        preferred,
        line.quantity,
        material.binId,
      )) {
        placed.push({ ...base, ...part });
      }
      continue;
    }
    // One document line per bin, with the lots taken from it.
    const byBin = new Map<string, { quantity: string; lots: LotQuantity[] }>();
    const lots = line.lots ?? [];
    if (lots.length === 0) {
      placed.push({ ...base, quantity: line.quantity, binId: null });
      continue;
    }
    for (const lot of lots) {
      const places = bins.filter((bin) => bin.lotId === lot.lotId);
      for (const part of takeFromBins(places, lot.quantity, null)) {
        const group = byBin.get(part.binId ?? "") ?? {
          quantity: "0",
          lots: [],
        };
        group.quantity = addDecimal(group.quantity, part.quantity);
        group.lots.push({ ...lot, quantity: part.quantity });
        byBin.set(part.binId ?? "", group);
      }
    }
    for (const [binId, group] of byBin) {
      placed.push({ ...base, ...group, binId: binId || null });
    }
  }
  return placed;
}

/** Says which bin each part goes back to: where it was taken from last. */
async function placeReturn(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    lines: readonly MaterialMoveLine[];
    materials: ReadonlyMap<string, MaterialRow>;
    items: ReadonlyMap<string, StockItem>;
    problems: PostingProblem[];
  },
): Promise<PlacedLine[]> {
  const { order, problems } = input;
  const out = (
    await orderMovements(context.tx, {
      workspaceId: order.workspaceId,
      orderId: order.id,
      kind: "issue",
    })
  ).map((row) => ({ ...row, quantity: multiplyDecimal(row.quantity, "-1") }));
  const placed: PlacedLine[] = [];
  for (const line of input.lines) {
    const material = input.materials.get(line.materialId);
    const item = material && input.items.get(material.itemId);
    if (!material || !item) continue;
    const base = {
      material,
      itemId: item.id,
      sourceLineId: material.id,
      note: line.note ?? null,
      direction: "in" as const,
    };
    const from = out.filter((row) => row.sourceLineId === material.id);
    if (!isTracked(item) || !line.lots?.length) {
      placed.push({
        ...base,
        quantity: line.quantity,
        binId: line.binId ?? from[0]?.binId ?? material.binId,
        lots: line.lots,
      });
      continue;
    }
    for (const lot of line.lots) {
      const here = from.filter((row) => row.lotId === lot.lotId);
      const issued = here.reduce(
        (sum, row) => addDecimal(sum, row.quantity),
        "0",
      );
      if (compareDecimal(lot.quantity, issued) > 0) {
        problems.push({
          code: "lot_not_issued",
          severity: "block",
          message: `${stockItemLabel(item)}: only ${issued} ${item.unitCode} of this lot is on the order.`,
          values: {
            item: stockItemLabel(item),
            lot: lot.number ?? null,
            issued,
            unit: item.unitCode,
          },
          target: { type: "inventory_lot", id: lot.lotId ?? "" },
        });
      }
      placed.push({
        ...base,
        quantity: lot.quantity,
        binId: line.binId ?? here[0]?.binId ?? null,
        lots: [lot],
      });
    }
  }
  return placed;
}

/**
 * Posts one issue or return on a locked order and moves its counters and
 * costs. Returns null when there is nothing to move.
 */
export async function moveMaterial(
  context: PostingContext,
  input: {
    order: WorkOrderRow;
    userId: string;
    direction: "out" | "in";
    postingDate: string;
    lines: readonly MaterialMoveLine[];
    /** Ties a backflush to the receipt it belongs to. */
    reference?: string | null;
    notes?: string | null;
    /** A backflush: what is needed is worked out, not typed. */
    automatic?: boolean;
    problems?: readonly PostingProblem[];
    acknowledgedWarnings?: readonly string[];
    history?: string;
  },
): Promise<{ documentId: string; number: string } | null> {
  const { order, userId, direction } = input;
  const { tx } = context;
  if (input.lines.length === 0) return null;
  const postStock = await writesStock(order);
  const siteId = siteOf(order, postStock);
  const materials = await lockMaterials(
    tx,
    order.id,
    input.lines.map((line) => line.materialId),
  );
  const items = await loadStockItems(
    tx,
    order.workspaceId,
    [...materials.values()].map((material) => material.itemId),
  );
  const settings = await loadProductionSettings(tx, order.workspaceId);
  const problems: PostingProblem[] = [...(input.problems ?? [])];
  const moving = new Map<string, string>();
  const lines = input.lines.map((line) => {
    const material = materials.get(line.materialId);
    const item = material && items.get(material.itemId);
    if (!material || !item) {
      throw new HTTPException(400, { message: "Item not found" });
    }
    const quantity = checkedQuantity(line.quantity, item);
    moving.set(
      material.id,
      addDecimal(moving.get(material.id) ?? "0", quantity),
    );
    if (
      direction === "out" &&
      !input.automatic &&
      postStock &&
      isTracked(item) &&
      settings.requireTrackedScan &&
      !line.scanned
    ) {
      problems.push({
        code: "scan_required",
        severity: "block",
        message: `${stockItemLabel(item)}: scan its label to issue it.`,
        values: { item: stockItemLabel(item) },
        target: target(material),
      });
    }
    return { ...line, quantity };
  });
  for (const [id, quantity] of moving) {
    const material = materials.get(id);
    const item = material && items.get(material.itemId);
    if (!material || !item) continue;
    if (direction === "out") {
      const problem = input.automatic
        ? null
        : overIssueProblem(
            material,
            item,
            quantity,
            settings,
            input.order.scrappedQuantity,
          );
      if (problem) problems.push(problem);
    } else if (compareDecimal(quantity, material.issuedQuantity) > 0) {
      const issued = roundDecimal(material.issuedQuantity);
      problems.push({
        code: "return_above_issued",
        severity: "block",
        message: `${stockItemLabel(item)}: only ${issued} ${item.unitCode} is on the order.`,
        values: { item: stockItemLabel(item), issued, unit: item.unitCode },
        target: target(material),
      });
    }
  }
  const placed: PlacedLine[] =
    !postStock || !siteId
      ? lines.flatMap((line) => {
          const material = materials.get(line.materialId);
          return material
            ? [
                {
                  material,
                  itemId: material.itemId,
                  quantity: line.quantity,
                  sourceLineId: material.id,
                  direction,
                  note: line.note ?? null,
                },
              ]
            : [];
        })
      : direction === "out"
        ? await placeIssue(context, { order, siteId, lines, materials, items })
        : await placeReturn(context, {
            order,
            lines,
            materials,
            items,
            problems,
          });

  const posted = await postSourceDocument(context, {
    workspaceId: order.workspaceId,
    userId,
    kind: "issue",
    siteId,
    postingDate: input.postingDate,
    source: { type: WORK_ORDER_RECORD_TYPE, id: order.id },
    reference: input.reference ?? null,
    notes: input.notes ?? null,
    lines: placed.map(({ material: _, ...line }) => line),
    postStock,
    problems,
    acknowledgedWarnings: input.acknowledgedWarnings,
  });

  const sign = direction === "out" ? "1" : "-1";
  for (const [id, quantity] of moving) {
    await tx
      .update(workOrderMaterialTable)
      .set({
        issuedQuantity: sql`${workOrderMaterialTable.issuedQuantity} + ${multiplyDecimal(quantity, sign)}::numeric`,
        updatedAt: new Date(),
      })
      .where(eq(workOrderMaterialTable.id, id));
  }
  await postMaterialCost(context, {
    order,
    userId,
    entryDate: input.postingDate,
    lines: posted.lines.flatMap((line) =>
      line.itemId
        ? [
            {
              documentLineId: line.id,
              itemId: line.itemId,
              operationId:
                materials.get(line.sourceLineId)?.operationId ?? null,
              quantity: multiplyDecimal(line.quantity, sign),
            },
          ]
        : [],
    ),
  });
  await orderHistory(
    tx,
    order,
    input.history ??
      (direction === "out" ? "material_issued" : "material_returned"),
    userId,
    {
      document: posted.number,
      materials: [...moving].map(([id, quantity]) => {
        const item = items.get(materials.get(id)?.itemId ?? "");
        return {
          item: item ? stockItemLabel(item) : "",
          quantity,
          unit: item?.unitCode ?? "",
        };
      }),
    },
  );
  announceOrder(context, order);
  return { documentId: posted.documentId, number: posted.number };
}

/** What each material still needs, to issue it all. */
export const stillNeeded = (material: MaterialRow) =>
  remaining(material.requiredQuantity, material.issuedQuantity);
