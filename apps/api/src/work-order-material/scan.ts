import { compareDecimal } from "@margaya/apps";
import { and, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { itemTable, lotTable } from "../database/schema";
import {
  type Executor,
  loadBins,
  loadStockItems,
  type StockItem,
} from "../inventory/catalog";
import { lotUseProblems } from "../lot/service";
import { normalizeScanCode, workspacePathOf } from "../scan/resolve";
import type { PostingProblem } from "../utils/posting";
import type { WorkOrderRow } from "../work-order/service";
import { remaining, smaller } from "./allocation";
import { isTracked, loadMaterials } from "./common";
import { stockByBin } from "./stock";

// What a scanned label means on one order. Reading only: the scan proposes
// a quantity and a place, and a tap issues it.

export type ScannedMaterial = {
  materialId: string;
  item: {
    id: string;
    number: string;
    revision: string;
    name: string;
    unit: string;
    decimals: number;
    tracking: StockItem["tracking"];
  };
  /** Null: an item label. A tracked item still needs its batch or serial. */
  lot: { id: string; number: string; expiresOn: string | null } | null;
  bin: { id: string; code: string } | null;
  /**
   * Still needed; one for a serial. What the scanned batch holds is not said:
   * that takes stock:read.
   */
  quantity: string;
  needsLot: boolean;
  problems: PostingProblem[];
};

/** The item or lot a label's link names. */
function linkTarget(path: string): { kind: "item" | "lot"; id: string } | null {
  const [page = ""] = path.split("?");
  const lot = /^(?:lots\/lot|production\/floor\/units)\/([^/]+)$/.exec(page);
  if (lot?.[1]) return { kind: "lot", id: lot[1] };
  const item = /^items\/item\/([^/]+)$/.exec(page);
  return item?.[1] ? { kind: "item", id: item[1] } : null;
}

export async function scanMaterial(
  executor: Executor,
  order: WorkOrderRow,
  input: {
    code: string;
    allowedOrigins: readonly string[];
    /** The operation someone works at: its own material comes first. */
    operationId?: string;
  },
): Promise<{ matches: ScannedMaterial[] }> {
  const code = normalizeScanCode(input.code);
  const materials = await loadMaterials(executor, order.id);
  if (!code || materials.length === 0) return { matches: [] };
  const { workspaceId } = order;
  const path = workspacePathOf(code, workspaceId, input.allowedOrigins);
  const link = path === null ? null : linkTarget(path);
  if (path !== null && !link) return { matches: [] };

  const itemIds = [...new Set(materials.map((material) => material.itemId))];
  const findLots = (where: SQL | undefined) =>
    executor
      .select({
        id: lotTable.id,
        itemId: lotTable.itemId,
        number: lotTable.number,
        expiresOn: lotTable.expiresOn,
      })
      .from(lotTable)
      .where(
        and(
          eq(lotTable.workspaceId, workspaceId),
          inArray(lotTable.itemId, itemIds),
          where,
        ),
      );
  const lots =
    link?.kind === "item"
      ? []
      : await findLots(
          link
            ? eq(lotTable.id, link.id)
            : sql`lower(${lotTable.number}) = lower(${code})`,
        );
  const scannedItems =
    link?.kind === "lot" || lots.length > 0
      ? []
      : await executor
          .select({ id: itemTable.id })
          .from(itemTable)
          .where(
            and(
              eq(itemTable.workspaceId, workspaceId),
              inArray(itemTable.id, itemIds),
              link
                ? eq(itemTable.id, link.id)
                : or(
                    sql`lower(${itemTable.number}) = lower(${code})`,
                    sql`lower(${itemTable.number} || ' ' || ${itemTable.revision}) = lower(${code})`,
                  ),
            ),
          );
  const found = [
    ...lots.map((lot) => ({ itemId: lot.itemId, lot })),
    ...scannedItems.map((item) => ({ itemId: item.id, lot: null })),
  ];
  if (found.length === 0) return { matches: [] };

  const items = await loadStockItems(
    executor,
    workspaceId,
    found.map((match) => match.itemId),
  );
  const stock = order.siteId
    ? await stockByBin(executor, {
        workspaceId,
        siteId: order.siteId,
        itemIds: [...items.keys()],
      })
    : new Map<string, never[]>();
  const matches: ScannedMaterial[] = [];
  for (const { itemId, lot } of found) {
    const item = items.get(itemId);
    // The line that still needs some, else the first of the item.
    const lines = materials
      .filter((material) => material.itemId === itemId)
      .sort(
        (a, b) =>
          Number(b.operationId === input.operationId) -
          Number(a.operationId === input.operationId),
      );
    const material =
      lines.find(
        (line) =>
          compareDecimal(line.requiredQuantity, line.issuedQuantity) > 0,
      ) ?? lines[0];
    if (!item || !material) continue;
    const needsLot = isTracked(item) && !lot;
    const bins = (stock.get(itemId) ?? []).filter((bin) =>
      lot ? bin.lotId === lot.id : !isTracked(item),
    );
    const bin = bins.find((entry) => entry.binId === material.binId) ?? bins[0];
    const needed = remaining(
      material.requiredQuantity,
      material.issuedQuantity,
    );
    const place = bin?.binId
      ? (await loadBins(executor, workspaceId, [bin.binId])).get(bin.binId)
      : undefined;
    matches.push({
      materialId: material.id,
      item: {
        id: item.id,
        number: item.number,
        revision: item.revision,
        name: item.name,
        unit: item.unitCode,
        decimals: item.unitDecimals,
        tracking: item.tracking,
      },
      lot: lot
        ? { id: lot.id, number: lot.number, expiresOn: lot.expiresOn }
        : null,
      bin: place ? { id: place.id, code: place.code } : null,
      quantity:
        lot && item.tracking === "serial" ? smaller(needed, "1") : needed,
      needsLot,
      problems:
        lot && order.siteId
          ? await lotUseProblems(executor, {
              workspaceId,
              siteId: order.siteId,
              uses: [{ lotId: lot.id }],
            })
          : [],
    });
  }
  return { matches };
}
