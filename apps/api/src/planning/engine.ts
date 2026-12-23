import type {
  PlannedOrderKind,
  PlanningActionKind,
  PlanningPolicy,
  PlanningReason,
} from "../database/schema";
import { addDays, daysBetween, isoWeek, laterDay, mondayOf } from "./dates";

// The planning engine: one pure pass over what a workspace has and needs.
// No database, no clock: "today" comes in, rows go out, so the same facts
// always give the same plan.
//
// Per item and site, by week:
// - demand: sales order lines, work order material, expected demand that
//   actual orders of the same week have not used up, and what made parents
//   need (exploded level by level through low-level codes);
// - supply: stock, open work and purchase orders, and the planned orders
//   people keep (firm, or inside the time fence).
// Open orders are pegged to the demand in date order: one that comes too
// late is expedited, too early deferred, not needed at all cancelled. What
// is still short becomes a new planned order, sized by the item's policy,
// due on the day it is needed and released its lead time before.

const EPSILON = 1e-9;

export type SourceType =
  | "sales_order"
  | "work_order"
  | "forecast"
  | "planned_order"
  | "safety_stock"
  | "purchase_order_line"
  | "stock";

export type Source = {
  type: SourceType;
  /** The record behind it; null for expected demand and safety stock. */
  id: string | null;
  /** What people call it: SO-12, WO-7, the parent item's number. */
  label: string;
  /** A draft order: counted as supply, though nobody released it yet. */
  draft?: boolean;
};

export type DemandRow = {
  itemId: string;
  siteId: string;
  day: string;
  quantity: number;
  source: Source;
  /**
   * Sold with chosen options: the parts those take, kits already replaced.
   * One array per configuration, so rows of the same one go together.
   */
  parts?: readonly PartLine[];
  /** How much of it open or finished orders make for this very line. */
  inWork?: number;
};

export type SupplyRow = {
  itemId: string;
  siteId: string;
  day: string;
  quantity: number;
  source: Source;
  /** Planning may suggest moving it (expedite or defer). */
  movable: boolean;
  /** Planning may suggest cancelling it. */
  cancellable: boolean;
};

export type KeptOrder = {
  id: string;
  itemId: string;
  siteId: string;
  kind: PlannedOrderKind;
  status: "planned" | "firm";
  quantity: number;
  dueDate: string;
  releaseDate: string;
  supplierId: string | null;
};

export type ForecastRow = {
  itemId: string;
  siteId: string;
  /** A Monday. */
  week: string;
  quantity: number;
};

export type BomLine = {
  componentId: string;
  /** Component units per parent unit, before loss. */
  quantityPer: number;
  /** Expected loss: 10 means that one of ten is lost. */
  scrapPercent?: number;
  /** A kit: its own parts are needed instead, never the kit itself. */
  phantom: boolean;
};

export type ItemFacts = {
  id: string;
  label: string;
  supply: "make" | "buy";
  /** Decimals of the item's unit: orders are rounded up to them. */
  decimals: number;
};

export type ItemSettings = {
  policy: PlanningPolicy;
  safetyStock: number;
  reorderPoint: number | null;
  reorderQuantity: number | null;
  maxQuantity: number | null;
  minOrder: number | null;
  multiple: number | null;
  periodWeeks: number;
  leadTimeDays: number;
  timeFenceDays: number;
  supplierId: string | null;
};

export type PlanFacts = {
  /** YYYY-MM-DD in the workspace's zone. */
  today: string;
  horizonWeeks: number;
  toleranceDays: number;
  items: ReadonlyMap<string, ItemFacts>;
  bom: ReadonlyMap<string, readonly BomLine[]>;
  /** Per `itemId|siteId`; missing pairs take `defaults`. */
  settings: ReadonlyMap<string, ItemSettings>;
  defaults: ItemSettings;
  /** Available stock per `itemId|siteId`. */
  stock: ReadonlyMap<string, number>;
  demand: readonly DemandRow[];
  supply: readonly SupplyRow[];
  forecasts: readonly ForecastRow[];
  kept: readonly KeptOrder[];
  /**
   * Sold per `itemId|siteId|week` (shipped too), which uses up expected
   * demand. Without it, the open sales demand of the week does.
   */
  sold?: ReadonlyMap<string, number>;
};

export type NewOrder = {
  /** One suggestion across runs: kind, item, site, week, index. */
  key: string;
  itemId: string;
  siteId: string;
  kind: PlannedOrderKind;
  quantity: number;
  dueDate: string;
  releaseDate: string;
  supplierId: string | null;
  reason: PlanningReason;
};

export type ActionTarget =
  | { type: "new"; key: string }
  | { type: "planned_order"; id: string }
  | { type: "work_order"; id: string }
  | { type: "purchase_order_line"; id: string };

export type PlanAction = {
  key: string;
  kind: PlanningActionKind;
  itemId: string;
  siteId: string;
  target: ActionTarget;
  quantity: number;
  currentDate: string | null;
  suggestedDate: string | null;
  reason: PlanningReason;
};

export type Bucket = {
  week: string;
  demand: number;
  supply: number;
  planned: number;
  /** Stock at the end of the week. */
  projected: number;
};

export type PlanRow = {
  itemId: string;
  siteId: string;
  level: number;
  onHand: number;
  floor: number;
  buckets: Bucket[];
  /** The first week stock falls below zero, if any. */
  shortWeek: string | null;
  /** The earliest release of a planned order not yet turned into one. */
  latestOrderDate: string | null;
  demand: DemandRow[];
  supply: SupplyRow[];
  planned: {
    key: string;
    kind: PlannedOrderKind;
    quantity: number;
    dueDate: string;
    releaseDate: string;
    keptId: string | null;
  }[];
};

export type PlanResult = {
  orders: NewOrder[];
  actions: PlanAction[];
  rows: PlanRow[];
  levels: Map<string, number>;
};

export const pairKey = (itemId: string, siteId: string) =>
  `${itemId}|${siteId}`;

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** Up to the unit's decimals, never down. */
export function roundUp(value: number, decimals: number): number {
  const scale = 10 ** Math.max(0, Math.min(6, decimals));
  return Math.ceil(value * scale - EPSILON * scale) / scale;
}

const multipleOf = (value: number, step: number) =>
  Math.ceil(value / step - EPSILON) * step;

/**
 * Low-level codes: 0 for what nothing uses, else one more than the deepest
 * parent. A loop (which the BOM guard keeps out) is cut where it closes.
 */
export function lowLevelCodes(
  bom: ReadonlyMap<string, readonly BomLine[]>,
): Map<string, number> {
  const levels = new Map<string, number>();
  const visit = (itemId: string, level: number, path: Set<string>) => {
    if ((levels.get(itemId) ?? -1) >= level) return;
    levels.set(itemId, level);
    path.add(itemId);
    for (const line of bom.get(itemId) ?? []) {
      if (!path.has(line.componentId)) {
        visit(line.componentId, level + 1, path);
      }
    }
    path.delete(itemId);
  };
  const used = new Set(
    [...bom.values()].flatMap((lines) => lines.map((l) => l.componentId)),
  );
  for (const itemId of [...bom.keys()].sort()) {
    if (!used.has(itemId)) visit(itemId, 0, new Set());
  }
  // Items only reachable through a loop.
  for (const itemId of [...bom.keys()].sort()) {
    if (!levels.has(itemId)) visit(itemId, 0, new Set());
  }
  return levels;
}

/** A parts list line as the database holds it. */
export const bomLineOf = (row: {
  componentId: string;
  quantity: string;
  factor: string | null;
  scrap: string | null;
  lineType: string;
}): BomLine => ({
  componentId: row.componentId,
  quantityPer: round6(Number(row.quantity) * Number(row.factor ?? 1)),
  scrapPercent: Number(row.scrap ?? 0),
  phantom: row.lineType === "kit",
});

/**
 * The share left after a loss: 10% leaves 0.9. A parts list refuses 100%;
 * should one get in, the line is planned without loss rather than without end.
 */
const keptShare = (scrapPercent = 0) =>
  scrapPercent > 0 && scrapPercent < 100 ? 1 - scrapPercent / 100 : 1;

export type PartLine = Omit<BomLine, "phantom">;

/** What one parent takes of a part, loss included. */
export const perParent = (line: PartLine) =>
  line.quantityPer / keptShare(line.scrapPercent);

/**
 * What so many parents take of a part. The same rule as materialFor in
 * work-order/quantities.ts, in numbers: that one is exact but too slow for
 * a whole workspace. A test holds the two together.
 */
export function partsFor(
  line: PartLine,
  parents: number,
  decimals: number,
): number {
  const scale = 10 ** Math.max(0, Math.min(6, decimals));
  const share = keptShare(line.scrapPercent);
  const needed = (line.quantityPer * parents) / share;
  // A sixth is stored as 0.166667: what storing it added is not needed.
  const rounded = Math.round(line.quantityPer * 1e6) % 10 !== 0;
  const least = rounded ? needed - (5e-7 * parents) / share : needed;
  // The nudge keeps an exact half from falling just below it.
  const nearest = Math.round(needed * scale + 1e-6);
  return (least <= nearest / scale + EPSILON ? nearest : nearest + 1) / scale;
}

/** A parent's lines with kits replaced by their own parts. */
export function flatLines(
  bom: ReadonlyMap<string, readonly BomLine[]>,
  itemId: string,
  depth = 0,
): PartLine[] {
  if (depth > 20) return [];
  return (bom.get(itemId) ?? []).flatMap((line) =>
    line.phantom && (bom.get(line.componentId)?.length ?? 0) > 0
      ? flatLines(bom, line.componentId, depth + 1).map((part) => ({
          componentId: part.componentId,
          quantityPer: round6(part.quantityPer * line.quantityPer),
          // Two losses one after the other, as one percentage.
          scrapPercent: round6(
            100 *
              (1 - keptShare(line.scrapPercent) * keptShare(part.scrapPercent)),
          ),
        }))
      : [
          {
            componentId: line.componentId,
            quantityPer: line.quantityPer,
            scrapPercent: line.scrapPercent ?? 0,
          },
        ],
  );
}

/** The parts lists with what chosen options take, for the levels. */
function withChosenParts(facts: PlanFacts) {
  const chosen = facts.demand.filter((row) => row.parts);
  if (chosen.length === 0) return facts.bom;
  const bom = new Map(facts.bom);
  const seen = new Set<readonly PartLine[]>();
  for (const { itemId, parts = [] } of chosen) {
    if (seen.has(parts)) continue;
    seen.add(parts);
    bom.set(itemId, [
      ...(bom.get(itemId) ?? []),
      ...parts.map((part) => ({ ...part, phantom: false })),
    ]);
  }
  return bom;
}

type Share = { parts?: readonly PartLine[]; quantity: number };

/**
 * Tells which parts lists the next pieces an item needs take. What is there
 * goes first to the lines it was made for, then to safety stock, then to
 * the earliest demand; the rest is made in that order too. Pieces nobody
 * asked for (a minimum order) take the plain list.
 */
function partsInTurn(
  demand: readonly DemandRow[],
  available: number,
  floor: number,
): (quantity: number) => Share[] {
  let left = Math.max(0, available);
  const open: Share[] = demand.map((row) => {
    const own = Math.min(row.inWork ?? 0, row.quantity, left);
    left -= own;
    return { parts: row.parts, quantity: row.quantity - own };
  });
  open.unshift({ quantity: Math.max(0, floor) });
  let index = 0;
  const take = (wanted: number) => {
    const shares = new Map<readonly PartLine[] | undefined, number>();
    let rest = wanted;
    while (rest > EPSILON) {
      const next = open[index];
      if (next && next.quantity <= EPSILON) {
        index += 1;
        continue;
      }
      const quantity = next ? Math.min(next.quantity, rest) : rest;
      if (next) next.quantity -= quantity;
      rest -= quantity;
      const parts = next?.parts;
      shares.set(parts, round6((shares.get(parts) ?? 0) + quantity));
    }
    return [...shares].map(([parts, quantity]) => ({ parts, quantity }));
  };
  take(left);
  return take;
}

function sizeOrder(
  net: number,
  settings: ItemSettings,
  input: { level: number; futureDemand: number },
): number {
  let quantity = net;
  switch (settings.policy) {
    case "fixed":
      if (settings.reorderQuantity && settings.reorderQuantity > 0) {
        quantity = multipleOf(net, settings.reorderQuantity);
      }
      break;
    case "reorder_point":
      if (settings.maxQuantity !== null) {
        quantity = Math.max(net, settings.maxQuantity - input.level);
      } else if (settings.reorderQuantity && settings.reorderQuantity > 0) {
        quantity = multipleOf(net, settings.reorderQuantity);
      }
      break;
    case "period":
      quantity = net + input.futureDemand;
      break;
    default:
      break;
  }
  if (settings.minOrder !== null && quantity < settings.minOrder) {
    quantity = settings.minOrder;
  }
  if (settings.multiple && settings.multiple > 0) {
    quantity = multipleOf(quantity, settings.multiple);
  }
  return round6(quantity);
}

type Peg = { day: string; total: number; row: DemandRow | null };

/** What stock may not fall below: the reorder point, or safety stock. */
export const floorOf = (settings: ItemSettings) =>
  settings.policy === "reorder_point"
    ? Math.max(settings.reorderPoint ?? 0, settings.safetyStock)
    : settings.safetyStock;

const kindOf = (item: ItemFacts): PlannedOrderKind =>
  item.supply === "make" ? "make" : "buy";

export function plan(
  facts: PlanFacts,
  options: { suggest: boolean } = { suggest: true },
): PlanResult {
  const { today, horizonWeeks, toleranceDays } = facts;
  const week0 = mondayOf(today);
  const lastDay = addDays(week0, horizonWeeks * 7 - 1);
  const weekIndex = (day: string) =>
    day < week0 ? 0 : Math.floor(daysBetween(week0, day) / 7);
  const weekStart = (index: number) => addDays(week0, index * 7);
  const levels = lowLevelCodes(withChosenParts(facts));
  const levelOf = (itemId: string) => levels.get(itemId) ?? 0;

  const demand = new Map<string, DemandRow[]>();
  const supply = new Map<string, SupplyRow[]>();
  const kept = new Map<string, KeptOrder[]>();
  const forecasts = new Map<string, ForecastRow[]>();
  const pairs = new Set<string>();
  const push = <T>(map: Map<string, T[]>, key: string, row: T) => {
    const list = map.get(key);
    if (list) list.push(row);
    else map.set(key, [row]);
    pairs.add(key);
  };
  for (const row of facts.demand) {
    if (row.day <= lastDay && row.quantity > EPSILON) {
      push(demand, pairKey(row.itemId, row.siteId), row);
    }
  }
  for (const row of facts.supply) {
    if (row.quantity > EPSILON)
      push(supply, pairKey(row.itemId, row.siteId), row);
  }
  for (const row of facts.kept)
    push(kept, pairKey(row.itemId, row.siteId), row);
  for (const row of facts.forecasts) {
    if (row.week >= week0 && row.week <= lastDay && row.quantity > EPSILON) {
      push(forecasts, pairKey(row.itemId, row.siteId), row);
    }
  }
  for (const key of facts.stock.keys()) pairs.add(key);
  // An item nothing asks for still keeps its safety stock or reorder point.
  for (const [key, settings] of facts.settings) {
    if (floorOf(settings) > EPSILON) pairs.add(key);
  }

  const orders: NewOrder[] = [];
  const actions: PlanAction[] = [];
  const rows: PlanRow[] = [];
  const done = new Set<string>();

  const explode = (
    parent: ItemFacts,
    siteId: string,
    quantity: number,
    day: string,
    source: Source,
    parts = flatLines(facts.bom, parent.id) as readonly PartLine[],
  ) => {
    for (const line of parts) {
      push(demand, pairKey(line.componentId, siteId), {
        itemId: line.componentId,
        siteId,
        day,
        quantity: partsFor(
          line,
          quantity,
          facts.items.get(line.componentId)?.decimals ?? 6,
        ),
        source,
      });
    }
  };

  const planPair = (key: string) => {
    const [itemId = "", siteId = ""] = key.split("|");
    const item = facts.items.get(itemId);
    if (!item) return;
    const settings = facts.settings.get(key) ?? facts.defaults;
    const kind = kindOf(item);
    const onHand = facts.stock.get(key) ?? 0;
    const floor = floorOf(settings);

    // Expected demand that actual orders of its week did not use up.
    const own = [...(demand.get(key) ?? [])];
    const soldByWeek = new Map<string, number>();
    for (const row of own) {
      if (row.source.type === "sales_order") {
        const week = weekStart(weekIndex(row.day));
        soldByWeek.set(week, (soldByWeek.get(week) ?? 0) + row.quantity);
      }
    }
    const soldIn = (week: string) =>
      facts.sold
        ? Math.max(
            facts.sold.get(`${key}|${week}`) ?? 0,
            soldByWeek.get(week) ?? 0,
          )
        : (soldByWeek.get(week) ?? 0);
    for (const row of forecasts.get(key) ?? []) {
      const left = row.quantity - soldIn(row.week);
      if (left > EPSILON) {
        own.push({
          itemId,
          siteId,
          day: laterDay(row.week, today),
          quantity: round6(left),
          source: { type: "forecast", id: null, label: "" },
        });
      }
    }
    own.sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        a.source.label.localeCompare(b.source.label) ||
        b.quantity - a.quantity,
    );

    // Pegging: stock first, then open orders and kept planned orders in
    // date order, against safety stock and then demand in date order.
    const pegs: Peg[] = [];
    let total = 0;
    if (floor > EPSILON) {
      total += floor;
      pegs.push({ day: today, total, row: null });
    }
    for (const row of own) {
      total = round6(total + row.quantity);
      pegs.push({ day: row.day, total, row });
    }
    const firstNeed = (covered: number) =>
      pegs.find((peg) => peg.total > covered + EPSILON) ?? null;

    type Receipt = {
      day: string;
      quantity: number;
      source: Source;
      movable: boolean;
      cancellable: boolean;
      target: Exclude<ActionTarget, { type: "new" }> | null;
    };
    const receipts: Receipt[] = [
      ...(supply.get(key) ?? []).map((row) => ({
        day: row.day,
        quantity: row.quantity,
        source: row.source,
        movable: row.movable,
        cancellable: row.cancellable,
        target:
          row.source.type === "work_order" && row.source.id
            ? ({ type: "work_order", id: row.source.id } as const)
            : row.source.type === "purchase_order_line" && row.source.id
              ? ({ type: "purchase_order_line", id: row.source.id } as const)
              : null,
      })),
      ...(kept.get(key) ?? []).map((order) => ({
        day: order.dueDate,
        quantity: order.quantity,
        source: {
          type: "planned_order" as const,
          id: order.id,
          label: item.label,
        },
        movable: true,
        cancellable: true,
        target: { type: "planned_order", id: order.id } as const,
      })),
    ].sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        (a.source.id ?? "").localeCompare(b.source.id ?? ""),
    );

    let covered = onHand;
    if (options.suggest) {
      for (const receipt of receipts) {
        const need = firstNeed(covered);
        covered = round6(covered + receipt.quantity);
        if (!receipt.target) continue;
        const targetKey = `${receipt.target.type}:${receipt.target.id}`;
        if (!need) {
          if (receipt.cancellable) {
            actions.push({
              key: `cancel:${targetKey}`,
              kind: "cancel",
              itemId,
              siteId,
              target: receipt.target,
              quantity: receipt.quantity,
              currentDate: receipt.day,
              suggestedDate: null,
              reason: {
                code: "not_needed",
                params: { order: receipt.source.label },
              },
            });
          }
          continue;
        }
        // Holding safety stock: never pulled in, pushed out or cancelled.
        if (!need.row || receipt.day < today || !receipt.movable) continue;
        const needDay = laterDay(need.day, today);
        const gap = daysBetween(needDay, receipt.day);
        if (Math.abs(gap) <= toleranceDays) continue;
        const moveKind = gap > 0 ? "expedite" : "defer";
        actions.push({
          key: `${moveKind}:${targetKey}`,
          kind: moveKind,
          itemId,
          siteId,
          target: receipt.target,
          quantity: receipt.quantity,
          currentDate: receipt.day,
          suggestedDate: needDay,
          reason: {
            code: moveKind === "expedite" ? "needed_earlier" : "needed_later",
            params: {
              order: receipt.source.label,
              week: isoWeek(needDay),
              source: need.row.source.label,
              sourceType: need.row.source.type,
              sourceId: need.row.source.id,
            },
          },
        });
      }
    } else {
      covered = round6(
        onHand + receipts.reduce((sum, row) => sum + row.quantity, 0),
      );
    }

    // What is still short: every open order counted as if it came when
    // needed (the expedite above asks for exactly that).
    const planned: PlanRow["planned"] = (kept.get(key) ?? []).map((order) => ({
      key: `planned_order:${order.id}`,
      kind: order.kind,
      quantity: order.quantity,
      dueDate: order.dueDate,
      releaseDate: order.releaseDate,
      keptId: order.id,
    }));
    const newHere: NewOrder[] = [];
    if (options.suggest && settings.policy !== "manual") {
      let available = covered;
      const perWeek = new Map<string, number>();
      for (let index = 0; index < pegs.length; index += 1) {
        const peg = pegs[index] as Peg;
        if (peg.total <= available + EPSILON) continue;
        const weekNo = weekIndex(peg.day);
        // Stock at the end of this week if nothing new came.
        const weekEnd = addDays(weekStart(weekNo), 6);
        const lastOfWeek =
          [...pegs].reverse().find((one) => one.day <= weekEnd)?.total ??
          peg.total;
        // One order for all that is short in the week, due the first day of it.
        const net = round6(lastOfWeek - available);
        const more = pegs
          .slice(index + 1)
          .filter((one) => one.row && one.day <= weekEnd).length;
        const level = round6(available - (lastOfWeek - floor));
        const periodEnd = addDays(
          weekStart(weekNo),
          7 * Math.max(1, settings.periodWeeks),
        );
        const future =
          settings.policy === "period"
            ? round6(
                ([...pegs].reverse().find((one) => one.day < periodEnd)
                  ?.total ?? lastOfWeek) - lastOfWeek,
              )
            : 0;
        const quantity = roundUp(
          sizeOrder(net, settings, { level, futureDemand: future }),
          item.decimals,
        );
        if (quantity <= EPSILON) continue;
        const fenceEnd = addDays(today, settings.timeFenceDays);
        let dueDate = laterDay(peg.day, today);
        const fenced = dueDate < fenceEnd;
        if (fenced) dueDate = fenceEnd;
        let releaseDate = addDays(dueDate, -settings.leadTimeDays);
        const late = releaseDate < today;
        if (late) releaseDate = today;
        const week = mondayOf(dueDate);
        const count = perWeek.get(week) ?? 0;
        perWeek.set(week, count + 1);
        const source = peg.row?.source ?? {
          type: "safety_stock" as const,
          id: null,
          label: "",
        };
        newHere.push({
          key: `${kind}:${itemId}:${siteId}:${week}:${count}`,
          itemId,
          siteId,
          kind,
          quantity,
          dueDate,
          releaseDate,
          supplierId: kind === "buy" ? settings.supplierId : null,
          reason: {
            code: "short",
            params: {
              quantity: roundUp(net, item.decimals),
              week: isoWeek(laterDay(peg.day, today)),
              source: source.label,
              sourceType: source.type,
              sourceId: source.id,
              more,
              late: late
                ? daysBetween(addDays(dueDate, -settings.leadTimeDays), today)
                : 0,
              fence: fenced ? 1 : 0,
            },
          },
        });
        available = round6(available + quantity);
      }
    }
    for (const order of newHere) {
      orders.push(order);
      planned.push({
        key: order.key,
        kind: order.kind,
        quantity: order.quantity,
        dueDate: order.dueDate,
        releaseDate: order.releaseDate,
        keptId: null,
      });
      actions.push({
        key: order.key,
        kind: order.kind === "make" ? "make" : "order",
        itemId,
        siteId,
        target: { type: "new", key: order.key },
        quantity: order.quantity,
        currentDate: null,
        suggestedDate: order.dueDate,
        reason: order.reason,
      });
    }
    if (options.suggest) {
      for (const order of kept.get(key) ?? []) {
        // A kept order still has to be turned into a real one.
        actions.push({
          key: `${order.kind === "make" ? "make" : "order"}:planned_order:${order.id}`,
          kind: order.kind === "make" ? "make" : "order",
          itemId,
          siteId,
          target: { type: "planned_order", id: order.id },
          quantity: order.quantity,
          currentDate: null,
          suggestedDate: order.dueDate,
          reason: {
            code: order.status === "firm" ? "firm" : "fenced",
            params: { week: isoWeek(order.dueDate) },
          },
        });
      }
    }

    // A made item's orders ask for their parts on the day they start.
    if (item.supply === "make") {
      const open = (supply.get(key) ?? []).reduce((s, r) => s + r.quantity, 0);
      const turn = own.some((row) => row.parts)
        ? partsInTurn(own, onHand + open, floor)
        : (quantity: number): Share[] => [{ quantity }];
      for (const order of [...planned].sort((a, b) =>
        a.dueDate.localeCompare(b.dueDate),
      )) {
        for (const { parts, quantity } of turn(order.quantity)) {
          explode(
            item,
            siteId,
            quantity,
            order.releaseDate,
            { type: "planned_order", id: order.keptId, label: item.label },
            parts,
          );
        }
      }
    }

    const buckets: Bucket[] = [];
    let projected = onHand;
    let shortWeek: string | null = null;
    for (let index = 0; index < horizonWeeks; index += 1) {
      const week = weekStart(index);
      const inWeek = (day: string) => weekIndex(day) === index;
      const weekDemand = round6(
        own
          .filter((row) => inWeek(row.day))
          .reduce((s, r) => s + r.quantity, 0),
      );
      const weekSupply = round6(
        receipts
          .filter(
            (row) => row.source.type !== "planned_order" && inWeek(row.day),
          )
          .reduce((s, r) => s + r.quantity, 0),
      );
      const weekPlanned = round6(
        planned
          .filter((row) => inWeek(row.dueDate))
          .reduce((s, r) => s + r.quantity, 0),
      );
      projected = round6(projected + weekSupply + weekPlanned - weekDemand);
      if (shortWeek === null && projected < -EPSILON) shortWeek = week;
      buckets.push({
        week,
        demand: weekDemand,
        supply: weekSupply,
        planned: weekPlanned,
        projected,
      });
    }
    const releases = planned.map((row) => row.releaseDate).sort();
    rows.push({
      itemId,
      siteId,
      level: levelOf(itemId),
      onHand,
      floor,
      buckets,
      shortWeek,
      latestOrderDate: releases[0] ?? null,
      demand: own,
      supply: [...(supply.get(key) ?? [])],
      planned,
    });
  };

  // Level by level: every parent has asked for its parts before a part is
  // netted, so a shared part collects all its needs and is planned once.
  for (;;) {
    const ready = [...pairs]
      .filter((key) => !done.has(key))
      .sort((a, b) => {
        const levelA = levelOf(a.split("|")[0] ?? "");
        const levelB = levelOf(b.split("|")[0] ?? "");
        return levelA - levelB || a.localeCompare(b);
      });
    const next = ready[0];
    if (next === undefined) break;
    const level = levelOf(next.split("|")[0] ?? "");
    for (const key of ready) {
      if (levelOf(key.split("|")[0] ?? "") !== level) break;
      done.add(key);
      planPair(key);
    }
  }

  return { orders, actions, rows, levels };
}
