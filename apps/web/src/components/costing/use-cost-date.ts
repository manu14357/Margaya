import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { formatCostDate } from "@/lib/costing/dates";

/**
 * Date formatters for costing screens: `day` adds the year when it isn't
 * this year; `fullDay` always does (lock dates, hold dates in sentences).
 */
export function useCostDate() {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const day = useCallback(
    (value: string) => formatCostDate(value, locale),
    [locale],
  );
  const fullDay = useCallback(
    (value: string) => formatCostDate(value, locale, { withYear: true }),
    [locale],
  );
  return { day, fullDay };
}
