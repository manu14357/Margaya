import { useTranslation } from "react-i18next";
import { SalesMoney } from "@/components/sales/money";
import { formatNumber } from "@/lib/format";

/**
 * A foreign document's total in the company currency, at the rate it kept.
 * Nothing for a document in the company currency, or without prices.
 */
export function CompanyTotal({
  document,
}: {
  document: {
    currency: string;
    companyCurrency: string;
    companyTotal: string | null;
    exchangeRate: string | null;
    pricesHidden: boolean;
  };
}) {
  const { t, i18n } = useTranslation();
  const { currency, companyCurrency, exchangeRate } = document;
  if (document.pricesHidden || currency === companyCurrency) return null;
  if (!exchangeRate || document.companyTotal === null) {
    return (
      <div className="text-end text-muted-foreground text-xs">
        <dd>{t("sales:taxes.noRate", { currency })}</dd>
      </div>
    );
  }
  return (
    <div className="flex items-baseline justify-between gap-6 text-muted-foreground text-xs">
      <dt
        title={t("sales:taxes.rateUsed", {
          currency,
          company: companyCurrency,
          rate: formatNumber(
            Number(exchangeRate),
            { maximumFractionDigits: 6 },
            i18n.language,
          ),
        })}
      >
        {t("sales:taxes.inCompany", { currency: companyCurrency })}
      </dt>
      <dd>
        <SalesMoney value={document.companyTotal} currency={companyCurrency} />
      </dd>
    </div>
  );
}
