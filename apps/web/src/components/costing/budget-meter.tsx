import { useTranslation } from "react-i18next";
import { Meter, MeterIndicator, MeterTrack } from "@/components/ui/meter";
import { cn } from "@/lib/cn";
import { budgetUsedPercent } from "@/lib/costing/money";

/**
 * Actual cost against a budget as a bar and a percentage. Over budget is
 * told in words as well as colour.
 */
export function BudgetMeter({
  actualMinor,
  budgetMinor,
  className,
}: {
  actualMinor: number;
  budgetMinor: number | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const percent = budgetUsedPercent(actualMinor, budgetMinor);
  if (percent === null) {
    return (
      <span className={cn("text-muted-foreground text-xs", className)}>
        {t("costing:budget.none")}
      </span>
    );
  }
  const over = percent > 100;
  return (
    <div className={cn("flex min-w-28 items-center gap-2", className)}>
      <Meter
        value={Math.min(percent, 100)}
        getAriaValueText={() =>
          over
            ? t("costing:budget.overText", { percent })
            : t("costing:budget.usedText", { percent })
        }
        aria-label={t("costing:budget.meterLabel")}
        className="flex-1"
      >
        <MeterTrack className="h-1.5 rounded-full bg-muted">
          <MeterIndicator
            className={cn(
              "rounded-full",
              over
                ? "bg-destructive"
                : percent >= 90
                  ? "bg-warning"
                  : "bg-primary",
            )}
          />
        </MeterTrack>
      </Meter>
      <span
        className={cn(
          "shrink-0 text-xs tabular-nums",
          over ? "font-medium text-destructive" : "text-muted-foreground",
        )}
      >
        {over
          ? t("costing:budget.over", { percent })
          : t("costing:budget.used", { percent })}
      </span>
    </div>
  );
}
