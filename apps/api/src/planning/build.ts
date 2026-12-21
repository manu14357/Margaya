import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  inventoryBalanceTable,
  inventoryItemSettingsTable,
  inventoryLocationTable,
  itemMethodLineTable,
  itemMethodTable,
  itemTable,
  lotTable,
  siteTable,
  supplierItemTable,
  unitTable,
} from "../database/schema";
import { availableSumOn } from "../inventory/balances";
import { workspaceToday } from "../utils/timezone";
import { addDays, earlierDay } from "./dates";
import {
  type BomLine,
  bomLineOf,
  flatLines,
  lowLevelCodes,
  type PartLine,
  partsFor,
  perParent,
} from "./engine";
import { loadPlanningSettings } from "./settings";
import { defaultPlanningSite } from "./sites";

// What can be built from the parts in stock now, and in which order to make
// the sub-assemblies of a build: deepest level first, each due when its
// parent starts. Quantities and dates only.

export type TreeItem = {
  id: string;
  number: string;
  revision: string;
  name: string;
  unit: string;
  decimals: number;
  supply: "make" | "buy";
};

export type BuildTree = {
  items: ReadonlyMap<string, TreeItem>;
  bom: ReadonlyMap<string, readonly BomLine[]>;
  /** Available now, at the site. */
  stock: ReadonlyMap<string, number>;
  /** Days from order to receipt, per item. */
  lead: ReadonlyMap<string, number>;
};

const EPSILON = 1e-9;
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;
/**
 * The most pieces that `fits` allows. Parts round up to whole units, so it
 * is found by halving rather than by dividing; `about` is close above it.
 */
function mostThat(
  fits: (pieces: number) => boolean,
  about: number,
  decimals: number,
) {
  const scale = 10 ** Math.max(0, Math.min(6, decimals));
  let low = 0;
  let high = Math.ceil(about * scale * 1.01) + 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle / scale)) low = middle;
    else high = middle - 1;
  }
  return low / scale;
}
const ceilTo = (value: number, decimals: number) => {
  const scale = 10 ** Math.max(0, Math.min(6, decimals));
  return Math.ceil(value * scale - EPSILON * scale) / scale;
};

/** The lines per part: one part may be on two lines, or come through a kit. */
function partsOf(tree: BuildTree, itemId: string) {
  const parts = new Map<string, PartLine[]>();
  for (const line of flatLines(tree.bom, itemId)) {
    parts.set(line.componentId, [...(parts.get(line.componentId) ?? []), line]);
  }
  return parts;
}

/** What so many parents take of one part, as a work order would ask. */
const needOf = (tree: BuildTree, lines: readonly PartLine[], parents: number) =>
  round6(
    lines.reduce(
      (sum, line) =>
        sum +
        partsFor(
          line,
          parents,
          tree.items.get(line.componentId)?.decimals ?? 6,
        ),
      0,
    ),
  );

export type Buildable = {
  /** Null when the item has no parts list to build from. */
  quantity: number | null;
  parts: {
    itemId: string;
    perUnit: number;
    available: number;
    /** It is what stops more from being built. */
    limiting: boolean;
  }[];
};

/** Built from stock alone, one level down (a kit's own parts count). */
export function buildableNow(tree: BuildTree, itemId: string): Buildable {
  const item = tree.items.get(itemId);
  const parts = partsOf(tree, itemId);
  if (!item || parts.size === 0) return { quantity: null, parts: [] };
  const rows = [...parts].map(([partId, lines]) => {
    const available = Math.max(0, tree.stock.get(partId) ?? 0);
    const per = lines.reduce((sum, line) => sum + perParent(line), 0);
    return {
      itemId: partId,
      perUnit: round6(per),
      available,
      lines,
      can: per > 0 ? available / per : Number.POSITIVE_INFINITY,
    };
  });
  const least = Math.min(...rows.map((row) => row.can));
  const quantity = Number.isFinite(least)
    ? mostThat(
        (pieces) =>
          rows.every(
            (row) => needOf(tree, row.lines, pieces) <= row.available + EPSILON,
          ),
        least,
        item.decimals,
      )
    : 0;
  return {
    quantity,
    parts: rows
      .map(({ can, lines: _, ...row }) => ({
        ...row,
        limiting: Number.isFinite(least) && can <= least + EPSILON,
      }))
      .sort(
        (a, b) =>
          Number(b.limiting) - Number(a.limiting) ||
          a.itemId.localeCompare(b.itemId),
      ),
  };
}

export type BuildStep = {
  itemId: string;
  level: number;
  /** What to make, or for a bought part what is short. */
  quantity: number;
  start: string;
  due: string;
  /** Start falls before today: it can't be ready by the date asked. */
  late: boolean;
};

/**
 * Nets the parts list against stock level by level (shared parts once, at
 * their deepest level) and dates each make step back from the build's due
 * date by its lead time. Bought parts that are short are listed as "buy".
 */
export function buildOrder(
  tree: BuildTree,
  input: { itemId: string; quantity: number; due: string; today: string },
): { make: BuildStep[]; buy: BuildStep[] } {
  const levels = lowLevelCodes(tree.bom);
  const level = (id: string) =>
    id === input.itemId ? 0 : (levels.get(id) ?? 0);
  const gross = new Map<string, number>([[input.itemId, input.quantity]]);
  const dueOf = new Map<string, string>([[input.itemId, input.due]]);
  const stock = new Map(tree.stock);
  const make: BuildStep[] = [];
  const buy: BuildStep[] = [];
  const done = new Set<string>();
  // Process an item only after every parent that needs it.
  for (let guard = 0; guard < 10_000; guard += 1) {
    const ready = [...gross.keys()]
      .filter((id) => !done.has(id))
      .sort((a, b) => level(a) - level(b) || a.localeCompare(b));
    const id = ready[0];
    if (!id) break;
    done.add(id);
    const item = tree.items.get(id);
    if (!item) continue;
    const need = gross.get(id) ?? 0;
    const have = id === input.itemId ? 0 : Math.max(0, stock.get(id) ?? 0);
    const net = ceilTo(Math.max(0, need - have), item.decimals);
    stock.set(id, Math.max(0, have - need));
    if (net <= EPSILON) continue;
    const due = dueOf.get(id) ?? input.due;
    const start = addDays(due, -(tree.lead.get(id) ?? 0));
    const step: BuildStep = {
      itemId: id,
      level: level(id),
      quantity: net,
      start,
      due,
      late: start < input.today,
    };
    const parts = partsOf(tree, id);
    if (item.supply !== "make" || parts.size === 0) {
      if (id !== input.itemId) buy.push(step);
      continue;
    }
    make.push(step);
    for (const [partId, lines] of parts) {
      gross.set(
        partId,
        round6((gross.get(partId) ?? 0) + needOf(tree, lines, net)),
      );
      const known = dueOf.get(partId);
      dueOf.set(partId, known ? earlierDay(known, start) : start);
    }
  }
  const order = (a: BuildStep, b: BuildStep) =>
    a.start.localeCompare(b.start) ||
    b.level - a.level ||
    a.itemId.localeCompare(b.itemId);
  return { make: make.sort(order), buy: buy.sort(order) };
}

/** Longest chain of lead times down the parts list: order to finished. */
export function cumulativeLead(
  tree: Pick<BuildTree, "bom" | "lead">,
  itemId: string,
  depth = 0,
): number {
  const own = tree.lead.get(itemId) ?? 0;
  if (depth > 20) return own;
  const below = (tree.bom.get(itemId) ?? []).map((line) =>
    line.phantom
      ? cumulativeLead(tree, line.componentId, depth + 1) -
        (tree.lead.get(line.componentId) ?? 0)
      : cumulativeLead(tree, line.componentId, depth + 1),
  );
  return own + Math.max(0, ...below);
}

/** The item's parts list, every level down, with stock and lead times at one site. */
export async function loadBuildTree(
  workspaceId: string,
  input: { itemId: string; siteId?: string },
): Promise<{ tree: BuildTree; siteId: string | null; today: string }> {
  const [root] = await db
    .select({ id: itemTable.id })
    .from(itemTable)
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        eq(itemTable.id, input.itemId),
      ),
    )
    .limit(1);
  if (!root) throw new HTTPException(404, { message: "Item not found" });
  let siteId = input.siteId ?? null;
  if (siteId) {
    const [site] = await db
      .select({ id: siteTable.id })
      .from(siteTable)
      .where(
        and(
          eq(siteTable.workspaceId, workspaceId),
          eq(siteTable.id, siteId),
          isNull(siteTable.archivedAt),
        ),
      )
      .limit(1);
    if (!site) throw new HTTPException(404, { message: "Site not found" });
  } else {
    siteId = await defaultPlanningSite(db, workspaceId);
  }
  const today = await workspaceToday(workspaceId);
  const bom = new Map<string, BomLine[]>();
  const seen = new Set<string>([input.itemId]);
  let frontier = [input.itemId];
  for (let depth = 0; depth < 20 && frontier.length > 0; depth += 1) {
    const lines = await db
      .select({
        parentId: itemMethodLineTable.parentItemId,
        componentId: itemMethodLineTable.componentItemId,
        quantity: itemMethodLineTable.quantity,
        factor: itemMethodLineTable.conversionFactor,
        scrap: itemMethodLineTable.scrapPercent,
        lineType: itemMethodLineTable.lineType,
      })
      .from(itemMethodLineTable)
      .innerJoin(
        itemMethodTable,
        eq(itemMethodTable.id, itemMethodLineTable.methodId),
      )
      .where(
        and(
          eq(itemMethodLineTable.workspaceId, workspaceId),
          eq(itemMethodTable.status, "active"),
          inArray(itemMethodLineTable.parentItemId, frontier),
        ),
      )
      .orderBy(asc(itemMethodLineTable.position), asc(itemMethodLineTable.id));
    const next: string[] = [];
    for (const line of lines) {
      const list = bom.get(line.parentId) ?? [];
      list.push(bomLineOf(line));
      bom.set(line.parentId, list);
      if (!seen.has(line.componentId)) {
        seen.add(line.componentId);
        next.push(line.componentId);
      }
    }
    frontier = next;
  }
  const ids = [...seen];
  const rows = await db
    .select({
      id: itemTable.id,
      number: itemTable.number,
      revision: itemTable.revision,
      name: itemTable.name,
      supply: itemTable.supply,
      unit: unitTable.code,
      decimals: unitTable.decimals,
    })
    .from(itemTable)
    .innerJoin(unitTable, eq(unitTable.id, itemTable.unitId))
    .where(
      and(
        eq(itemTable.workspaceId, workspaceId),
        inArray(itemTable.id, ids),
        ne(itemTable.kind, "service"),
      ),
    );
  const items = new Map<string, TreeItem>(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        number: row.number,
        revision: row.revision,
        name: row.name,
        unit: row.unit,
        decimals: row.decimals,
        supply: row.supply === "make" ? "make" : "buy",
      },
    ]),
  );
  const stock = new Map<string, number>();
  const lead = new Map<string, number>();
  const settings = await loadPlanningSettings(db, workspaceId);
  if (siteId) {
    const [balances, stockSettings, suppliers] = await Promise.all([
      db
        .select({
          itemId: inventoryBalanceTable.itemId,
          available: availableSumOn(today),
        })
        .from(inventoryBalanceTable)
        .leftJoin(
          inventoryLocationTable,
          eq(
            inventoryLocationTable.registerItemId,
            inventoryBalanceTable.binId,
          ),
        )
        .leftJoin(lotTable, eq(lotTable.id, inventoryBalanceTable.lotId))
        .where(
          and(
            eq(inventoryBalanceTable.workspaceId, workspaceId),
            eq(inventoryBalanceTable.siteId, siteId),
            inArray(inventoryBalanceTable.itemId, ids),
          ),
        )
        .groupBy(inventoryBalanceTable.itemId),
      db
        .select({
          itemId: inventoryItemSettingsTable.itemId,
          leadTimeDays: inventoryItemSettingsTable.leadTimeDays,
        })
        .from(inventoryItemSettingsTable)
        .where(
          and(
            eq(inventoryItemSettingsTable.workspaceId, workspaceId),
            eq(inventoryItemSettingsTable.siteId, siteId),
            inArray(inventoryItemSettingsTable.itemId, ids),
          ),
        ),
      db
        .select({
          itemId: supplierItemTable.itemId,
          leadTimeDays: supplierItemTable.leadTimeDays,
        })
        .from(supplierItemTable)
        .where(
          and(
            eq(supplierItemTable.workspaceId, workspaceId),
            eq(supplierItemTable.active, true),
            inArray(supplierItemTable.itemId, ids),
          ),
        )
        .orderBy(
          sql`${supplierItemTable.preferred} desc`,
          asc(supplierItemTable.createdAt),
        ),
    ]);
    for (const row of balances)
      stock.set(row.itemId, Number(row.available ?? 0));
    const fromStock = new Map(
      stockSettings.map((row) => [row.itemId, row.leadTimeDays]),
    );
    const fromSupplier = new Map<string, number | null>();
    for (const row of suppliers) {
      if (!fromSupplier.has(row.itemId))
        fromSupplier.set(row.itemId, row.leadTimeDays);
    }
    for (const item of items.values()) {
      lead.set(
        item.id,
        fromStock.get(item.id) ??
          (item.supply === "buy" ? fromSupplier.get(item.id) : null) ??
          settings.defaultLeadTimeDays,
      );
    }
  }
  return { tree: { items, bom, stock, lead }, siteId, today };
}

const text = (value: number) => round6(value).toString();
const itemView = (tree: BuildTree, id: string) => {
  const item = tree.items.get(id);
  return {
    id,
    number: item?.number ?? "",
    revision: item?.revision ?? "",
    name: item?.name ?? "",
    unit: item?.unit ?? "",
  };
};

/** For the item page: buildable now, the part that limits it, and the build order. */
export async function readBuild(
  workspaceId: string,
  input: { itemId: string; siteId?: string; quantity?: string; due?: string },
) {
  const { tree, siteId, today } = await loadBuildTree(workspaceId, input);
  const now = buildableNow(tree, input.itemId);
  const quantity = input.quantity ? Number(input.quantity) : null;
  const steps =
    quantity && quantity > 0 && now.quantity !== null
      ? buildOrder(tree, {
          itemId: input.itemId,
          quantity,
          due:
            input.due && input.due >= today
              ? input.due
              : addDays(today, cumulativeLead(tree, input.itemId)),
          today,
        })
      : null;
  const stepView = (step: BuildStep) => ({
    item: itemView(tree, step.itemId),
    level: step.level,
    quantity: text(step.quantity),
    start: step.start,
    due: step.due,
    late: step.late,
  });
  return {
    siteId,
    today,
    buildable: now.quantity === null ? null : text(now.quantity),
    parts: now.parts.map((part) => ({
      item: itemView(tree, part.itemId),
      perUnit: text(part.perUnit),
      available: text(part.available),
      limiting: part.limiting,
    })),
    cumulativeLeadDays: cumulativeLead(tree, input.itemId),
    make: steps ? steps.make.map(stepView) : [],
    buy: steps ? steps.buy.map(stepView) : [],
  };
}
