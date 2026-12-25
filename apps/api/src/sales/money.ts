import {
  addDecimal,
  compareDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { currencyDigits } from "../purchase-order/money";

// One way to add up quotes, orders, invoices and estimates. Each line is
// rounded to the currency before it is added, so the printed lines always add
// up to the printed total. Tax is rounded once per tax code, on the sum of
// that code's lines; a line without a code takes the document's own
// percent, so a document with no codes adds up exactly as before.

export type SalesAmountLine = {
  quantity: string;
  unitPrice: string;
  /** 0 to 100, on this line. */
  discountPercent?: string | null;
  /** The copy of the line's tax code rate; null: the document's. */
  taxRate?: string | null;
  taxCodeId?: string | null;
  /** The code's label, for the breakdown ("VAT20"). */
  taxCode?: string | null;
};

/** One row of the tax breakdown: a code (or the document's own percent). */
export type SalesTaxLine = {
  taxCodeId: string | null;
  code: string | null;
  rate: string;
  base: string;
  tax: string;
};

export type SalesTotals = {
  subtotal: string;
  tax: string;
  total: string;
  /** Per code; one row with a null code for lines on the document's percent. */
  taxes?: SalesTaxLine[];
};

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

/** Far below what `numeric(18, 4)` holds, so sums of lines still fit. */
export const MAX_LINE_AMOUNT = "100000000000";

/** Whether a line comes to more than any order, quote or bill can hold. */
export function isLineTooLarge(line: SalesAmountLine): boolean {
  return (
    compareDecimal(
      multiplyDecimal(line.quantity, line.unitPrice),
      MAX_LINE_AMOUNT,
    ) >= 0
  );
}

/** Tax on a base at a percent, rounded to the currency. */
export function taxOn(base: string, rate: string, currency: string): string {
  return roundDecimal(
    multiplyDecimal(multiplyDecimal(base, rate), "0.01"),
    currencyDigits(currency),
  );
}

/**
 * The tax breakdown: lines grouped by code and rate (a line keeps the rate
 * it was given), plus the lines on the document's own percent. Rows come in
 * the order their first line does; empty groups are left out, except the
 * document's own row when there are no lines at all.
 */
export function salesTaxBreakdown(
  lines: readonly SalesAmountLine[],
  taxPercent: string,
  currency: string,
): SalesTaxLine[] {
  const groups = new Map<string, SalesTaxLine>();
  for (const line of lines) {
    const coded = line.taxRate !== null && line.taxRate !== undefined;
    const rate = coded ? (line.taxRate as string) : taxPercent;
    const taxCodeId = coded ? (line.taxCodeId ?? null) : null;
    const key = coded ? `code|${taxCodeId ?? ""}|${rate}` : "document";
    const amount = salesLineAmount(line, currency);
    const group = groups.get(key);
    if (group) group.base = addDecimal(group.base, amount);
    else {
      groups.set(key, {
        taxCodeId,
        code: coded ? (line.taxCode ?? null) : null,
        rate,
        base: amount,
        tax: "0",
      });
    }
  }
  if (groups.size === 0) {
    return [
      { taxCodeId: null, code: null, rate: taxPercent, base: "0", tax: "0" },
    ];
  }
  return [...groups.values()].map((group) => ({
    ...group,
    tax: taxOn(group.base, group.rate, currency),
  }));
}

export function salesTotals(
  lines: readonly SalesAmountLine[],
  taxPercent: string,
  currency: string,
): SalesTotals & { taxes: SalesTaxLine[] } {
  const subtotal = lines.reduce(
    (sum, line) => addDecimal(sum, salesLineAmount(line, currency)),
    "0",
  );
  const taxes = salesTaxBreakdown(lines, taxPercent, currency);
  const tax = taxes.reduce((sum, row) => addDecimal(sum, row.tax), "0");
  return { subtotal, tax, total: addDecimal(subtotal, tax), taxes };
}

/** Whether a breakdown is worth printing: some line carries a code. */
export function hasTaxCodes(taxes: readonly SalesTaxLine[] | undefined) {
  return (taxes ?? []).some((row) => row.taxCodeId !== null || row.code);
}

/**
 * A document amount in the company currency, with the rate the document
 * kept; null when the currencies differ and no rate was kept ("No rate").
 */
export function inCompanyCurrency(
  amount: string,
  input: {
    currency: string;
    companyCurrency: string;
    exchangeRate: string | null;
  },
): string | null {
  if (input.currency === input.companyCurrency) return amount;
  if (!input.exchangeRate || compareDecimal(input.exchangeRate, "0") <= 0) {
    return null;
  }
  return roundDecimal(
    multiplyDecimal(amount, input.exchangeRate, 12),
    currencyDigits(input.companyCurrency),
  );
}
