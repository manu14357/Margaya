import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";

// Splitting quantities over bins and units. Pure, in decimal strings. What an
// order needs is worked out in work-order/quantities.ts.

/** `a` − `b`, never below zero. */
export function remaining(a: string, b: string): string {
  const left = addDecimal(a, `-${roundDecimal(b)}`);
  return compareDecimal(left, "0") > 0 ? left : "0";
}

/** The smaller of two quantities. */
export const smaller = (a: string, b: string) =>
  roundDecimal(compareDecimal(a, b) <= 0 ? a : b);

export type BinStock = { binId: string | null; onHand: string };

/**
 * Takes `quantity` from bins in the order given. What is not there is asked
 * of the first bin, so the stock check names it. `bins` is used up, so two
 * lines of one item don't count the same pieces twice.
 */
export function takeFromBins(
  bins: BinStock[],
  quantity: string,
  fallbackBinId: string | null,
): { binId: string | null; quantity: string }[] {
  const taken: { binId: string | null; quantity: string }[] = [];
  let left = quantity;
  for (const bin of bins) {
    if (compareDecimal(left, "0") <= 0) break;
    if (compareDecimal(bin.onHand, "0") <= 0) continue;
    const part = smaller(bin.onHand, left);
    bin.onHand = addDecimal(bin.onHand, `-${part}`);
    left = addDecimal(left, `-${part}`);
    taken.push({ binId: bin.binId, quantity: part });
  }
  if (compareDecimal(left, "0") > 0) {
    const [first] = taken;
    if (first) first.quantity = addDecimal(first.quantity, left);
    else taken.push({ binId: fallbackBinId, quantity: left });
  }
  return taken;
}

export type OutputUnit = { lotId: string; status: string; received: boolean };

const UNIT_ORDER = ["completed", "in_progress", "planned"];

/**
 * Which serial units a receipt without named lots takes: finished ones
 * first, then those being made, then the rest, in their own order.
 */
export function unitsToReceive(
  units: readonly OutputUnit[],
  count: number,
): string[] {
  return units
    .filter((unit) => !unit.received && UNIT_ORDER.includes(unit.status))
    .map((unit, index) => ({ ...unit, index }))
    .sort(
      (a, b) =>
        UNIT_ORDER.indexOf(a.status) - UNIT_ORDER.indexOf(b.status) ||
        a.index - b.index,
    )
    .slice(0, count)
    .map((unit) => unit.lotId);
}
