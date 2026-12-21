import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";

// First-in-first-out as plain arithmetic, so it can be tested without a
// database. Quantities are in the item's own unit, costs in the company
// currency per unit.

export type OpenLayer = {
  id: string;
  receivedOn: string;
  entryNumber: number;
  remaining: string;
  /** Null: nobody knows what it cost. */
  unitCost: string | null;
};

export type LayerTake = {
  layerId: string;
  quantity: string;
  unitCost: string | null;
};

const QUANTITY_SCALE = 6;
const COST_SCALE = 6;

/** Oldest first: by the day it counts for, then by the order it came in. */
export function byAge(a: OpenLayer, b: OpenLayer): number {
  if (a.receivedOn !== b.receivedOn)
    return a.receivedOn < b.receivedOn ? -1 : 1;
  return a.entryNumber - b.entryNumber;
}

/**
 * Takes `quantity` from the layers, the first named layer first (a
 * reversal of a receipt takes from that receipt's own layer), then the
 * oldest. What the layers can't cover is returned as `uncovered`: stock that
 * went below zero, or that was there before first-in-first-out started.
 */
export function takeFromLayers(
  layers: readonly OpenLayer[],
  quantity: string,
  firstLayerId?: string | null,
): { takes: LayerTake[]; uncovered: string } {
  const ordered = [...layers]
    .filter((layer) => compareDecimal(layer.remaining, "0") > 0)
    .sort(byAge);
  if (firstLayerId) {
    const index = ordered.findIndex((layer) => layer.id === firstLayerId);
    if (index > 0) ordered.unshift(...ordered.splice(index, 1));
  }
  let left = roundDecimal(quantity, QUANTITY_SCALE);
  const takes: LayerTake[] = [];
  for (const layer of ordered) {
    if (compareDecimal(left, "0") <= 0) break;
    const take =
      compareDecimal(layer.remaining, left) >= 0 ? left : layer.remaining;
    takes.push({ layerId: layer.id, quantity: take, unitCost: layer.unitCost });
    left = addDecimal(left, `-${take}`);
  }
  return {
    takes,
    uncovered: compareDecimal(left, "0") > 0 ? left : "0",
  };
}

/** The value of takes, plus what was uncovered at `fallbackCost`. */
export function takesValue(
  takes: readonly { quantity: string; unitCost: string }[],
  uncovered = "0",
  fallbackCost: string | null = null,
): string {
  let value = "0";
  for (const take of takes) {
    value = addDecimal(
      value,
      multiplyDecimal(take.quantity, take.unitCost, 12),
      12,
    );
  }
  if (fallbackCost !== null && compareDecimal(uncovered, "0") > 0) {
    value = addDecimal(value, multiplyDecimal(uncovered, fallbackCost, 12), 12);
  }
  return value;
}

/**
 * A weighted unit cost, or null with nothing to weigh or with a part nobody
 * knows a cost for: that is not a cost of zero.
 */
export function weightedCost(
  parts: readonly { quantity: string; unitCost: string | null }[],
): string | null {
  let quantity = "0";
  const known: { quantity: string; unitCost: string }[] = [];
  for (const { quantity: piece, unitCost } of parts) {
    if (unitCost === null) return null;
    quantity = addDecimal(quantity, piece);
    known.push({ quantity: piece, unitCost });
  }
  if (compareDecimal(quantity, "0") <= 0) return null;
  return roundDecimal(
    divideDecimal(takesValue(known), quantity, 12),
    COST_SCALE,
  );
}

/**
 * What is left of a layer on a day: its quantity less what was taken by
 * movements counted up to then (reversals give back, so they subtract).
 */
export function remainingOn(
  layer: { quantity: string; receivedOn: string },
  uses: readonly { postingDate: string; quantity: string }[],
  date: string,
): string {
  if (layer.receivedOn > date) return "0";
  let left = layer.quantity;
  for (const use of uses) {
    if (use.postingDate <= date) {
      left = addDecimal(left, multiplyDecimal(use.quantity, "-1"));
    }
  }
  return compareDecimal(left, "0") > 0 ? left : "0";
}
