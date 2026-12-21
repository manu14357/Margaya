import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { type SalesTotals, salesLineAmount, salesTotals } from "../sales/money";

// What a quote adds up to. A line with several quantities counts with one of
// them: the one the customer took, else the one with the lowest amount, so the
// list and the page can say "From {lowest total}". A charge always counts.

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
  /** The line's tax code and its kept rate; null: the quote's. */
  taxCodeId?: string | null;
  taxRate?: string | null;
  /** The code's label for the breakdown. */
  taxCode?: string | null;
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
    const entry = taken
      ? line.breaks.find((one) => one.id === line.acceptedBreakId)
      : lowestBreak(line.breaks, quote.currency);
    if (!entry) return [];
    return [
      {
        ...entry,
        taxCodeId: line.taxCodeId ?? null,
        taxRate: line.taxRate ?? null,
        taxCode: line.taxCode ?? null,
      },
    ];
  });
  return {
    ...salesTotals(chosen, quote.taxPercent, quote.currency),
    from: !taken && quoted.some((line) => line.breaks.length > 1),
  };
}

export const breakAmount = salesLineAmount;

/** The quantity whose amount is lowest; on a tie, the smaller quantity. */
function lowestBreak<T extends Break>(
  breaks: readonly T[],
  currency: string,
): T | undefined {
  let best: { entry: T; amount: string } | undefined;
  for (const entry of breaks) {
    const amount = salesLineAmount(entry, currency);
    if (!best || compareDecimal(amount, best.amount) < 0) {
      best = { entry, amount };
    }
  }
  return best?.entry;
}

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
