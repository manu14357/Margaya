import { addDecimal, multiplyDecimal, roundDecimal } from "@margaya/apps";
import { currencyDigits } from "../purchase-order/money";

// One way to add up quotes, orders, invoices and estimates. Each line is
// rounded to the currency before it is added, so the printed lines always add
// up to the printed total; tax is rounded once, on the sum.

export type SalesAmountLine = {
  quantity: string;
  unitPrice: string;
  /** 0 to 100, on this line. */
  discountPercent?: string | null;
};
export type SalesTotals = { subtotal: string; tax: string; total: string };

export function salesLineAmount(
  line: SalesAmountLine,
  currency: string,
): string {
  const gross = multiplyDecimal(line.quantity, line.unitPrice);
  const keep = addDecimal("100", `-${line.discountPercent || "0"}`);
  return roundDecimal(
    multiplyDecimal(multiplyDecimal(gross, keep), "0.01"),
    currencyDigits(currency),
  );
}

export function salesTotals(
  lines: readonly SalesAmountLine[],
  taxPercent: string,
  currency: string,
): SalesTotals {
  const subtotal = lines.reduce(
    (sum, line) => addDecimal(sum, salesLineAmount(line, currency)),
    "0",
  );
  const tax = roundDecimal(
    multiplyDecimal(multiplyDecimal(subtotal, taxPercent), "0.01"),
    currencyDigits(currency),
  );
  return { subtotal, tax, total: addDecimal(subtotal, tax) };
}
