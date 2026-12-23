import { useTranslation } from "react-i18next";
import { trimZeros } from "@/components/purchasing/quote-ui";

/** One row of a document's tax breakdown, as the API adds it up. */
export type TaxRow = {
  taxCodeId: string | null;
  code: string | null;
  rate: string;
  tax: string | null;
};

/** Whether a line carries a code, so the tax shows per code. */
export const hasTaxCodes = (taxes: readonly TaxRow[] | undefined) =>
  (taxes ?? []).some((row) => row.taxCodeId !== null || row.code !== null);

/**
 * The tax rows of a document's totals: one per code when a line has one,
 * else null and the page shows its own single tax row.
 */
export function useTaxRows(taxes: readonly TaxRow[] | undefined) {
  const { t } = useTranslation();
  if (!hasTaxCodes(taxes)) return null;
  return (taxes ?? [])
    .filter((row) => row.taxCodeId !== null || Number(row.rate) !== 0)
    .map((row) => ({
      key: `${row.taxCodeId ?? "other"}|${row.rate}`,
      label: row.code
        ? t("sales:taxes.row", { code: row.code, rate: trimZeros(row.rate) })
        : t("sales:taxes.otherRow", { rate: trimZeros(row.rate) }),
      tax: row.tax,
    }));
}
