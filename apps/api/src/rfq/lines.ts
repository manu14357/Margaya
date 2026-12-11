import { compareDecimal, roundDecimal } from "@margaya/apps";
import type { Executor } from "../inventory/catalog";
import { bad, prepareLine } from "../purchase-order/lines";

// A requested or quoted line before it is saved: its item or text, its unit
// and the quantities to price. The order lines' own checks run here too, so
// a line that can be quoted can also be ordered.

export type LineTarget = {
  itemId?: string | null;
  description?: string | null;
  unitId?: string | null;
  conversionFactor?: string | null;
  supplierPartNumber?: string | null;
};

/** Distinct quantities, smallest first, as they are stored. */
export function sortedQuantities(quantities: readonly string[]): string[] {
  const rounded = quantities.map((quantity) => roundDecimal(quantity));
  const unique = rounded.filter(
    (quantity, index) =>
      rounded.findIndex((other) => compareDecimal(other, quantity) === 0) ===
      index,
  );
  if (unique.length !== rounded.length) {
    bad("quantities: each quantity once");
  }
  return unique.sort((a, b) => compareDecimal(a, b));
}

export async function prepareQuoteLine(
  executor: Executor,
  context: {
    workspaceId: string;
    /** Null for a request's line, which is asked of several suppliers. */
    supplierId: string | null;
    currency: string;
    date: string;
  },
  input: LineTarget,
  quantities: readonly string[],
) {
  const sorted = sortedQuantities(quantities);
  let prepared: Awaited<ReturnType<typeof prepareLine>> | null = null;
  for (const quantity of sorted) {
    prepared = await prepareLine(
      executor,
      { ...context, supplierId: context.supplierId ?? "" },
      {
        itemId: input.itemId,
        description: input.description,
        unitId: input.unitId,
        conversionFactor: input.conversionFactor,
        supplierPartNumber: input.supplierPartNumber,
        quantity,
        // A price of its own keeps the price list out of it.
        unitPrice: "0",
      },
    );
  }
  if (!prepared) bad("quantities: at least one");
  return {
    quantities: sorted,
    itemId: prepared.itemId,
    description: prepared.description,
    unitId: prepared.unitId,
    conversionFactor: prepared.conversionFactor,
    supplierPartNumber: prepared.supplierPartNumber,
  };
}
