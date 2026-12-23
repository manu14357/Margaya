import { useTranslation } from "react-i18next";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { readPriceTrace } from "@/fetchers/finance/pricing";

/** "Distributor rule, −8%", or the rule's name alone when it set a price. */
export function usePriceTrace() {
  const { t } = useTranslation();
  return (value: string | null | undefined): string | null => {
    const trace = readPriceTrace(value);
    if (!trace) return null;
    return trace.kind === "discount"
      ? t("sales:pricingRules.trace.discount", {
          rule: trace.rule,
          percent: trimZeros(trace.percent),
        })
      : trace.rule;
  };
}

/** Under a line's price: the pricing rule that made it. Nothing without one. */
export function PriceTraceNote({
  trace,
  className,
}: {
  trace: string | null | undefined;
  className?: string;
}) {
  const { t } = useTranslation();
  const describe = usePriceTrace();
  const text = describe(trace);
  if (!text) return null;
  const list = readPriceTrace(trace);
  return (
    <span
      className={className ?? "break-words text-muted-foreground text-xs"}
      title={
        list?.kind === "discount" && list.list
          ? t("sales:pricingRules.trace.offList", { list: list.list })
          : t("sales:pricingRules.trace.byRule")
      }
    >
      {text}
    </span>
  );
}
