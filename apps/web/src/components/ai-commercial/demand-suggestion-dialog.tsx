import { TrendingUp } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
} from "@/components/maintenance/maintenance-common";
import {
  useDay,
  useQuantity,
} from "@/components/material-planning/planning-words";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { Skeleton } from "@/components/ui/skeleton";
import type { ForecastSuggestion } from "@/fetchers/ai/commercial";
import { usePlanningMutations } from "@/hooks/mutations/planning/use-planning-mutations";
import { useForecastSuggestion } from "@/hooks/queries/ai/use-commercial";
import { toast } from "@/lib/toast";
import { AiWords } from "./ai-words";

type Suggested = NonNullable<ForecastSuggestion["suggestion"]>;

/** How a suggestion was worked out, in the reader's words. */
export function useForecastMethod() {
  const { t } = useTranslation();
  return ({ method, parameter }: Pick<Suggested, "method" | "parameter">) => {
    switch (method) {
      case "moving_average":
        return t("ai:commercial.demand.movingAverage", {
          count: parameter ?? 0,
        });
      case "exponential_smoothing":
        return t("ai:commercial.demand.smoothing");
      case "seasonal_naive":
        return t("ai:commercial.demand.lastYear");
    }
  };
}

/**
 * A suggested demand for one item at one site, worked out from past sales
 * orders. The grid changes only when the person takes it, and Undo puts back
 * what was there.
 */
export function DemandSuggestionDialog({
  workspaceId,
  item,
  site,
  from,
  weeks,
  onClose,
}: {
  workspaceId: string;
  item: { id: string; number: string; unit: string };
  site: { id: string; name: string };
  /** The first week the grid shows. */
  from?: string;
  weeks: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const quantity = useQuantity();
  const day = useDay();
  const method = useForecastMethod();
  const input = { itemId: item.id, siteId: site.id, from, weeks };
  const answer = useForecastSuggestion(workspaceId, input);
  const { saveForecast } = usePlanningMutations(workspaceId);
  const [error, setError] = useState<string | null>(null);
  const data = answer.data;
  const suggestion = data?.suggestion ?? null;
  const rows = suggestion?.weeks ?? [];

  const write = (cells: { week: string; quantity: string }[]) =>
    saveForecast.mutateAsync({ itemId: item.id, siteId: site.id, cells });
  const failed = (caught: unknown) =>
    errorText(caught, t("planning:forecast.saveFailed"));
  const take = async () => {
    setError(null);
    try {
      await write(
        rows.map(({ week, quantity: value }) => ({ week, quantity: value })),
      );
    } catch (caught) {
      setError(failed(caught));
      return;
    }
    onClose();
    toast.success(t("ai:commercial.demand.taken", { item: item.number }), {
      action: {
        label: t("ai:commercial.undo"),
        onClick: () => {
          void write(
            rows.map(({ week, current }) => ({
              week,
              quantity: current ?? "0",
            })),
          ).catch((caught) => toast.error(failed(caught)));
        },
      },
    });
  };

  return (
    <FormDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("ai:commercial.demand.title", { item: item.number })}
      description={t("ai:commercial.demand.description", { site: site.name })}
      submitLabel={t("ai:commercial.demand.take")}
      submitDisabled={rows.length === 0}
      pending={saveForecast.isPending}
      error={error}
      className="sm:max-w-lg"
      onSubmit={() => void take()}
    >
      {answer.isPending ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : answer.isError ? (
        <LoadError onRetry={() => void answer.refetch()} />
      ) : !suggestion || !data ? (
        <p className="text-sm">
          {t("ai:commercial.demand.tooLittle", {
            weeks: data?.historyWeeks ?? 0,
            sales: data?.weeksWithDemand ?? 0,
            needed: data?.neededWeeks ?? 0,
            neededSales: data?.neededWeeksWithDemand ?? 0,
          })}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm">{t("ai:commercial.demand.past")}</p>
      ) : (
        <>
          <div className="flex gap-2 text-sm">
            <TrendingUp
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 space-y-0.5">
              <p>{method(suggestion)}</p>
              <p className="text-muted-foreground text-xs">
                {t("ai:commercial.demand.error", {
                  count: suggestion.testedWeeks,
                  error: quantity(suggestion.error),
                  average: quantity(suggestion.average),
                  unit: item.unit,
                })}
              </p>
            </div>
          </div>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <caption className="sr-only">
                {t("ai:commercial.demand.title", { item: item.number })}
              </caption>
              <thead>
                <tr className="border-b text-muted-foreground text-xs">
                  <th
                    scope="col"
                    className="px-3 py-1.5 text-start font-medium"
                  >
                    {t("ai:commercial.demand.week")}
                  </th>
                  <th scope="col" className="px-3 py-1.5 text-end font-medium">
                    {t("ai:commercial.demand.now")}
                  </th>
                  <th scope="col" className="px-3 py-1.5 text-end font-medium">
                    {t("ai:commercial.demand.suggested")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((week) => (
                  <tr
                    key={week.week}
                    className="border-border/60 border-b last:border-0"
                  >
                    <th
                      scope="row"
                      className="px-3 py-1 text-start font-normal"
                    >
                      {t("planning:grids.week", { number: week.number })}{" "}
                      <span className="text-muted-foreground text-xs">
                        {day(week.week)}
                      </span>
                    </th>
                    <td className="px-3 py-1 text-end text-muted-foreground tabular-nums">
                      {quantity(week.current)}
                    </td>
                    <td className="px-3 py-1 text-end font-medium tabular-nums">
                      {quantity(week.quantity)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <AiWords
            workspaceId={workspaceId}
            app="planning"
            topic={{ kind: "forecast", input }}
            label={t("ai:commercial.explain")}
          />
        </>
      )}
    </FormDialog>
  );
}
