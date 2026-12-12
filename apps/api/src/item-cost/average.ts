import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";

// The moving average, as plain arithmetic. Quantities are in the item's own
// unit and above zero; on hand may be below zero where a site allows it.

/**
 * The moving average after `quantity` arrives at `unitCost`. Nothing (or
 * less) on hand before it: the new cost. `onHand` is what was there before.
 */
export function averageCost(input: {
  onHand: string;
  cost: string | null;
  quantity: string;
  unitCost: string;
}): string {
  if (input.cost === null || compareDecimal(input.onHand, "0") <= 0) {
    return roundDecimal(input.unitCost);
  }
  return divideDecimal(
    addDecimal(
      multiplyDecimal(input.onHand, input.cost, 12),
      multiplyDecimal(input.quantity, input.unitCost, 12),
      12,
    ),
    addDecimal(input.onHand, input.quantity),
  );
}

/**
 * The average without a receipt that is taken back, or null when it can't be
 * told any more: nothing else is on hand, or too much of it left meanwhile.
 */
export function averageWithout(input: {
  /** On hand with the receipt still in it. */
  onHand: string;
  cost: string;
  quantity: string;
  unitCost: string;
}): string | null {
  const rest = addDecimal(input.onHand, `-${input.quantity}`);
  if (compareDecimal(rest, "0") <= 0) return null;
  const value = addDecimal(
    multiplyDecimal(input.onHand, input.cost, 12),
    multiplyDecimal(`-${input.quantity}`, input.unitCost, 12),
    12,
  );
  if (compareDecimal(value, "0") <= 0) return null;
  return divideDecimal(value, rest);
}

/** One row of an item's cost history, as the replay reads it. */
export type CostEntry = {
  entryNumber: number;
  kind:
    | "opening"
    | "manual"
    | "cleared"
    | "purchase"
    | "production"
    | "takeback";
  quantity: string | null;
  unitCost: string | null;
  onHandBefore: string | null;
  /** A takeback: the receipt it takes back. */
  reversesEntry: number | null;
};

const COST_SCALE = 6;
const isReset = (entry: CostEntry) =>
  entry.kind === "opening" ||
  entry.kind === "manual" ||
  entry.kind === "cleared" ||
  ((entry.kind === "purchase" || entry.kind === "production") &&
    entry.quantity === null);

/** Where a replay may start: the last reset before `entryNumber`, or 0. */
export function replayStart(
  entries: readonly CostEntry[],
  entryNumber: number,
): number {
  let start = 0;
  for (const entry of entries) {
    if (entry.entryNumber < entryNumber && isReset(entry)) {
      start = Math.max(start, entry.entryNumber);
    }
  }
  return start;
}

/**
 * The moving average replayed from its history, every receipt taken back
 * left out as if it never arrived (P3-11):
 *
 * - a receipt counts only with what is left of it after its takebacks;
 * - what was on hand before a later receipt loses what a takeback took
 *   away when that takeback came after it: that stock would never have
 *   been there. A takeback before it was already out of that figure;
 * - a cost a person set, or an opening one, starts again from that number;
 *   clearing starts from nothing.
 *
 * Issues need no row: they leave the average as it is. Null: no cost.
 * Each step is rounded as the stored cost is, so a replay of an untouched
 * history gives back the number that stands.
 */
export function replayAverage(entries: readonly CostEntry[]): string | null {
  const sorted = [...entries].sort((a, b) => a.entryNumber - b.entryNumber);
  const takebacks = sorted.filter((entry) => entry.kind === "takeback");
  let cost: string | null = null;
  for (const entry of sorted) {
    if (entry.kind === "takeback") continue;
    if (entry.kind === "cleared") {
      cost = null;
      continue;
    }
    if (entry.unitCost === null) continue;
    if (entry.kind === "opening" || entry.kind === "manual") {
      cost = roundDecimal(entry.unitCost, COST_SCALE);
      continue;
    }
    if (entry.quantity === null) {
      cost = roundDecimal(entry.unitCost, COST_SCALE);
      continue;
    }
    let left = entry.quantity;
    let shift = "0";
    for (const back of takebacks) {
      if (back.reversesEntry === entry.entryNumber) {
        left = addDecimal(left, `-${back.quantity ?? "0"}`);
      } else if (
        back.reversesEntry !== null &&
        back.reversesEntry < entry.entryNumber &&
        back.entryNumber > entry.entryNumber
      ) {
        shift = addDecimal(shift, back.quantity ?? "0");
      }
    }
    if (compareDecimal(left, "0") <= 0) continue;
    cost = roundDecimal(
      averageCost({
        onHand: addDecimal(entry.onHandBefore ?? "0", `-${shift}`),
        cost,
        quantity: left,
        unitCost: entry.unitCost,
      }),
      COST_SCALE,
    );
  }
  return cost;
}
