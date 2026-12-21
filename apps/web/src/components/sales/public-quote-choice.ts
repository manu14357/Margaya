import { addDecimal, multiplyDecimal, roundDecimal } from "@margaya/apps";
import type {
  PublicQuote,
  PublicQuoteLine,
  QuoteAcceptance,
} from "@/fetchers/sales/public-quote";

// What a customer has chosen on a quote's page. The API reads every price
// again from the quote that was sent; the sum here only shows what is coming.

/** Undefined: not decided yet. Null: left out. Else the quantity's key. */
export type Choices = Record<string, string | null | undefined>;

export const isGoods = (line: PublicQuoteLine) =>
  line.kind === "item" && !line.noQuote;

/** One quantity is taken unless left out; several wait for a choice. */
export function firstChoices(quote: PublicQuote): Choices {
  return Object.fromEntries(
    quote.lines
      .filter(isGoods)
      .map((line) => [
        line.key,
        line.breaks.length === 1 ? line.breaks[0]?.key : undefined,
      ]),
  );
}

/** The first line still waiting for a quantity. */
export const undecided = (quote: PublicQuote, choices: Choices) =>
  quote.lines.find((line) => isGoods(line) && choices[line.key] === undefined);

export function chosenLines(
  quote: PublicQuote,
  choices: Choices,
): QuoteAcceptance["lines"] {
  return quote.lines.filter(isGoods).flatMap((line) => {
    const breakKey = choices[line.key];
    return breakKey ? [{ lineKey: line.key, breakKey }] : [];
  });
}

/** Whether a line has a tax rate of its own, so no one percent is right. */
export const taxPerLine = (quote: PublicQuote) =>
  quote.lines.some((line) => line.taxRate !== null);

/** The chosen lines with every charge, and tax once per rate on their sum. */
export function chosenTotals(quote: PublicQuote, choices: Choices) {
  let subtotal = "0";
  const bases = new Map<string, { rate: string; base: string }>();
  for (const line of quote.lines) {
    if (line.noQuote) continue;
    const taken =
      line.kind === "charge"
        ? line.breaks[0]
        : line.breaks.find((entry) => entry.key === choices[line.key]);
    if (!taken) continue;
    subtotal = addDecimal(subtotal, taken.amount);
    const rate = line.taxRate ?? quote.taxPercent;
    const key =
      line.taxRate === null ? "quote" : `${line.taxCode ?? ""}|${rate}`;
    const base = addDecimal(bases.get(key)?.base ?? "0", taken.amount);
    bases.set(key, { rate, base });
  }
  const taxAmount = [...bases.values()].reduce(
    (sum, { rate, base }) =>
      addDecimal(
        sum,
        roundDecimal(
          multiplyDecimal(multiplyDecimal(base, rate), "0.01"),
          quote.currencyDigits,
        ),
      ),
    "0",
  );
  return { subtotal, taxAmount, total: addDecimal(subtotal, taxAmount) };
}
