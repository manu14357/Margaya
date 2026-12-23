import { roundDecimal } from "@margaya/apps";
import { exchangeRateOn } from "../costing/exchange";
import type { Executor } from "../inventory/catalog";
import { companyCurrency } from "../item-cost/service";
import { z } from "../openapi";
import type { PdfKeyValue, PdfLabel } from "../pdf/spec";
import {
  hasTaxCodes,
  inCompanyCurrency,
  type SalesTaxLine,
} from "../sales/money";
import { loadTaxCodes } from "./tax-codes";

// Tax breakdowns and currency rates on sales documents. The sums
// themselves come from sales/money.ts; this file shapes them for answers
// and keeps the rate a document stores.

/** One breakdown row as answered: amounts null without sales_price:read. */
export const salesTaxRowSchema = z.object({
  taxCodeId: z.string().nullable(),
  code: z.string().nullable().openapi({
    description: "The code's label; null for lines on the document's percent.",
  }),
  rate: z.string(),
  base: z.string().nullable(),
  tax: z.string().nullable(),
});

export const salesTaxRowsField = z.array(salesTaxRowSchema).openapi({
  description:
    "Tax per code: lines with a code are taxed at the rate they kept, the rest at the document's percent. Rounded once per row.",
});

export function salesTaxRows(
  taxes: readonly SalesTaxLine[] | undefined,
  prices: boolean,
) {
  return (taxes ?? []).map((row) => ({
    taxCodeId: row.taxCodeId,
    code: row.code,
    rate: roundDecimal(row.rate, 3),
    base: prices ? row.base : null,
    tax: prices ? row.tax : null,
  }));
}

/** Lines with the label of their code, for salesTotals' breakdown. */
export async function withTaxLabels<T extends { taxCodeId?: string | null }>(
  executor: Executor,
  workspaceId: string,
  lines: readonly T[],
): Promise<(T & { taxCode: string | null })[]> {
  const codes = await loadTaxCodes(
    executor,
    workspaceId,
    lines.flatMap((line) => line.taxCodeId ?? []),
  );
  return lines.map((line) => ({
    ...line,
    taxCode: line.taxCodeId ? (codes.get(line.taxCodeId)?.code ?? null) : null,
  }));
}

/**
 * The rate a sales document keeps: one unit of its currency in the company
 * currency on `date`. Null for the company currency itself, and when no
 * rate exists that day (the screens then say "No rate").
 */
export async function documentExchangeRate(
  executor: Executor,
  workspaceId: string,
  currency: string,
  date: string,
): Promise<string | null> {
  const company = await companyCurrency(executor, workspaceId);
  if (currency === company) return null;
  return exchangeRateOn(executor, {
    workspaceId,
    from: currency,
    to: company,
    date,
  });
}

/** The document's total in the company currency, on its detail answers. */
export const companyTotalFields = {
  companyCurrency: z.string(),
  companyTotal: z.string().nullable().openapi({
    description:
      "The total in the company currency, at the rate the document kept. Null without sales prices, or when no rate was kept.",
  }),
};

export async function companyTotalOf(
  executor: Executor,
  document: {
    workspaceId: string;
    currency: string;
    exchangeRate: string | null;
  },
  total: string,
  prices: boolean,
) {
  const company = await companyCurrency(executor, document.workspaceId);
  return {
    companyCurrency: company,
    companyTotal: prices
      ? inCompanyCurrency(total, { ...document, companyCurrency: company })
      : null,
  };
}

/**
 * The tax rows a printed document shows: one per code when any line has a
 * code (lines without one print at the document's percent), otherwise the
 * document's own row, unchanged.
 */
export function pdfTaxRows(
  taxes: readonly Pick<SalesTaxLine, "code" | "rate" | "tax">[] | undefined,
  documentRow: PdfKeyValue | null,
  amount: (value: string) => string,
  percent: (value: string) => string,
): PdfKeyValue[] {
  if (!taxes || !hasTaxCodes(taxes as SalesTaxLine[])) {
    return documentRow ? [documentRow] : [];
  }
  return taxes
    .filter((row) => row.code !== null || Number(row.tax) !== 0)
    .map((row): PdfKeyValue => {
      const label: PdfLabel = row.code
        ? {
            t: "sales:taxes.pdfRow",
            values: { code: row.code, rate: percent(row.rate) },
          }
        : { t: "sales:taxes.pdfOther", values: { rate: percent(row.rate) } };
      return { label, value: amount(row.tax) };
    });
}
