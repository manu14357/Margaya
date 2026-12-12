import { useTranslation } from "react-i18next";
import { formatAmount } from "@/components/purchasing/price";
import { cn } from "@/lib/cn";

/**
 * A sales price or total in the reader's locale; null is an amount the API
 * kept back from someone without sales_price:read.
 */
export function SalesMoney({
  value,
  currency,
  decimals,
  className,
}: {
  value: string | null;
  currency: string;
  /** Most decimals to show: 6 for a unit price. */
  decimals?: number;
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  if (value === null) {
    return (
      <span
        className={cn("text-muted-foreground", className)}
        title={t("sales:prices.hiddenHint")}
      >
        {t("sales:prices.hidden")}
      </span>
    );
  }
  return (
    <span className={cn("tabular-nums", className)}>
      {formatAmount(value, currency, i18n.resolvedLanguage, decimals)}
    </span>
  );
}
