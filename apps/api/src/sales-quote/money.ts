import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { type SalesTotals, salesLineAmount, salesTotals } from "../sales/money";

// What a quote adds up to. A line with several quantities counts with one of
// them: the one the customer took, else the smallest. A charge always counts.

type Break = {
  id: string;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
};
export type PricedLine = {
  noQuote: boolean;
  acceptedBreakId: string | null;
  /** Smallest quantity first. */
  breaks: readonly Break[];
};

export function quoteTotals(
  quote: { currency: string; taxPercent: string; answeredAt: Date | null },
  lines: readonly PricedLine[],
): SalesTotals & {
  /** Nobody chose yet, and a line has several quantities. */
  from: boolean;
} {
  const quoted = lines.filter((line) => !line.noQuote);
  const taken = quoted.some((line) => line.acceptedBreakId !== null);
  const chosen = quoted.flatMap((line) => {
    if (taken) {
      return (
        line.breaks.find((entry) => entry.id === line.acceptedBreakId) ?? []
      );
    }
    return line.breaks[0] ?? [];
  });
  return {
    ...salesTotals(chosen, quote.taxPercent, quote.currency),
    from: !taken && quoted.some((line) => line.breaks.length > 1),
  };
}

export const breakAmount = salesLineAmount;

/** The price of one after the discount, at most 6 decimals. */
export function netPrice(
  entry: Pick<Break, "unitPrice" | "discountPercent">,
): string {
  return roundDecimal(
    divideDecimal(
      multiplyDecimal(
        entry.unitPrice,
        addDecimal("100", `-${entry.discountPercent}`),
        12,
      ),
      "100",
      12,
    ),
  );
}

/** What is left of the price after the cost, in percent; null at price 0. */
export function marginPercent(
  entry: Pick<Break, "unitPrice" | "discountPercent">,
  unitCost: string | null,
): string | null {
  if (unitCost === null) return null;
  const price = netPrice(entry);
  if (compareDecimal(price, "0") <= 0) return null;
  return roundDecimal(
    multiplyDecimal(
      divideDecimal(addDecimal(price, `-${unitCost}`), price, 12),
      "100",
      6,
    ),
    1,
  );
}
