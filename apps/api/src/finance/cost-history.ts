import { addDecimal, compareDecimal } from "@margaya/apps";
import type { CostEntry } from "../item-cost/average";

/** A row of an item's cost history with the day it counts from. */
export type DatedCostEntry = CostEntry & { day: string };

/**
 * The cost history of an item as it stood at the end of `date`: the rows
 * dated up to then, in the order they were booked. What was on hand before a
 * receipt counts stock of receipts booked earlier but dated later; that
 * stock was not there yet, so it is taken off again.
 */
export function entriesOn(
  entries: readonly DatedCostEntry[],
  date: string,
): CostEntry[] {
  const later = entries.filter(
    (entry) =>
      entry.day > date &&
      (entry.kind === "purchase" || entry.kind === "production"),
  );
  return entries
    .filter((entry) => entry.day <= date)
    .map(({ day: _, ...entry }) => {
      if (entry.onHandBefore === null) return entry;
      let onHandBefore = entry.onHandBefore;
      for (const receipt of later) {
        if (receipt.entryNumber > entry.entryNumber) continue;
        let left = receipt.quantity ?? "0";
        for (const back of entries) {
          if (
            back.reversesEntry === receipt.entryNumber &&
            back.entryNumber < entry.entryNumber
          ) {
            left = addDecimal(left, `-${back.quantity ?? "0"}`);
          }
        }
        if (compareDecimal(left, "0") > 0) {
          onHandBefore = addDecimal(onHandBefore, `-${left}`);
        }
      }
      return { ...entry, onHandBefore };
    });
}
