import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { formatHours, formatMoney } from "@/lib/costing/money";

/** Formatters for one currency in the reader's language. */
export function useMoney(currency: string | undefined) {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage;
  const money = useCallback(
    (minor: number) => formatMoney(minor, currency ?? "USD", locale),
    [currency, locale],
  );
  // Null is time the API withholds (no cost_rate:read): an empty cell.
  const hours = useCallback(
    (seconds: number | null) =>
      seconds === null ? "" : formatHours(seconds, locale),
    [locale],
  );
  return { money, hours };
}
