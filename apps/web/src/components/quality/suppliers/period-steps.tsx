import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { ScorecardPeriod } from "@/fetchers/quality/supplier-quality";
import { localDay } from "../quality-states";

/** "December 2026", or "Q4 2026" for a quarter. */
export function periodLabel(
  start: string,
  period: ScorecardPeriod,
  locale: string,
): string {
  const date = new Date(`${start}T00:00:00`);
  if (period === "month") {
    return new Intl.DateTimeFormat(locale, {
      month: "long",
      year: "numeric",
    }).format(date);
  }
  return `Q${Math.floor(date.getMonth() / 3) + 1} ${date.getFullYear()}`;
}

/** The day before `day`. */
export function dayBefore(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  date.setDate(date.getDate() - 1);
  return localDay(date);
}

/** Back and forward one period at a time, never past today's. */
export function PeriodSteps({
  period,
  start,
  end,
  onDate,
}: {
  period: ScorecardPeriod;
  start: string;
  /** The next period's first day. */
  end: string;
  /** Any day of the period to show. */
  onDate: (date: string) => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("quality:scorecard.previous")}
        onClick={() => onDate(dayBefore(start))}
      >
        <ChevronLeft aria-hidden className="rtl:rotate-180" />
      </Button>
      <h2
        className="min-w-36 text-center font-medium text-sm"
        aria-live="polite"
      >
        {periodLabel(start, period, i18n.language)}
      </h2>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("quality:scorecard.next")}
        disabled={end > localDay()}
        onClick={() => onDate(end)}
      >
        <ChevronRight aria-hidden className="rtl:rotate-180" />
      </Button>
    </div>
  );
}
