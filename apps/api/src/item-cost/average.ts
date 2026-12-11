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
