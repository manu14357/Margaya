import { CalendarCheck, CalendarX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  DeliveryCheck,
  DeliveryQuery,
} from "@/fetchers/planning/planning";
import { useDeliveryCheck } from "@/hooks/queries/planning/use-planning";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { useDay, useQuantity } from "./planning-words";

/** Bar heights of the available-to-promise chart, 0..1 of the tallest week. */
export function atpHeights(weeks: readonly { available: string }[]): number[] {
  const values = weeks.map((week) => Math.max(0, Number(week.available)));
  const top = Math.max(...values, 0);
  return values.map((value) => (top > 0 ? value / top : 0));
}

/** The answer of a delivery check: the day, where it comes from, and the weeks. */
export function DeliveryAnswer({ check }: { check: DeliveryCheck }) {
  const { t } = useTranslation();
  const day = useDay();
  const quantity = useQuantity();
  const source = {
    stock: t("planning:delivery.fromStock"),
    lead_time: t("planning:delivery.fromLeadTime", {
      count: check.leadTimeDays,
    }),
    capacity: t("planning:delivery.fromCapacity"),
    unknown: t("planning:delivery.unknown"),
  }[check.source];
  const shown = check.weeks.slice(0, 12);
  const heights = atpHeights(shown);
  const free = heights.some((height) => height > 0);
  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="font-medium">
          {check.date
            ? t("planning:delivery.earliest", { day: day(check.date) })
            : source}
        </p>
        {check.date && (
          <p className="text-muted-foreground text-xs">{source}</p>
        )}
        {check.fits !== null && (
          <p
            className={cn(
              "text-xs",
              check.fits
                ? "text-success-foreground"
                : "text-destructive-foreground",
            )}
          >
            {check.fits
              ? t("planning:delivery.fits", { day: day(check.requestedDate) })
              : t("planning:delivery.late", { day: day(check.requestedDate) })}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          {t("planning:delivery.suggestedLead", {
            count: check.suggestedLeadDays,
          })}
        </p>
      </div>
      <figure className="space-y-1">
        <figcaption className="text-muted-foreground text-xs">
          {t("planning:delivery.chartTitle")}
        </figcaption>
        {!free && (
          <p className="text-[13px]">{t("planning:delivery.nothingFree")}</p>
        )}
        {free && (
          <>
            <div className="flex h-16 items-end gap-0.5" aria-hidden>
              {shown.map((week, index) => (
                <div
                  key={week.week}
                  title={t("planning:delivery.chartBar", {
                    week: week.number,
                    quantity: quantity(week.available),
                  })}
                  className="min-w-0 flex-1 rounded-t-[4px] bg-primary/80 hover:bg-primary"
                  style={{
                    height: `${Math.max(2, Math.round((heights[index] ?? 0) * 100))}%`,
                  }}
                />
              ))}
            </div>
            <div
              className="flex justify-between text-[11px] text-muted-foreground"
              aria-hidden
            >
              <span>
                {t("planning:grids.week", { number: shown[0]?.number ?? "" })}
              </span>
              <span>
                {t("planning:grids.week", {
                  number: shown.at(-1)?.number ?? "",
                })}
              </span>
            </div>
          </>
        )}
        <table className="sr-only">
          <caption>{t("planning:delivery.chartTitle")}</caption>
          <tbody>
            {shown.map((week) => (
              <tr key={week.week}>
                <th scope="row">
                  {t("planning:grids.week", { number: week.number })}
                </th>
                <td>{quantity(week.available)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figure>
    </div>
  );
}

/** The answer in a few sentences, when AI is on for Planning. */
export function DeliveryWords({
  workspaceId,
  query,
}: {
  workspaceId: string;
  query: DeliveryQuery;
}) {
  const { t } = useTranslation();
  return (
    <AiWords
      workspaceId={workspaceId}
      app="planning"
      topic={{ kind: "delivery", input: query }}
      label={t("ai:commercial.explain")}
    />
  );
}

/**
 * "Check delivery" beside a quote or order line: when the quantity could
 * leave, read only. Hidden while Planning is off or without planning:read.
 */
export function DeliveryCheckButton({
  workspaceId,
  query,
  onUseLeadDays,
}: {
  workspaceId: string;
  query: DeliveryQuery | null;
  /** A quote line: takes the suggested lead time in days. */
  onUseLeadDays?: (days: number) => void;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const mayRead = useWorkspacePermission().canReadPlanning();
  const [open, setOpen] = useState(false);
  const check = useDeliveryCheck(workspaceId, open ? query : null);
  if (!isEnabled("planning") || !mayRead || !query?.itemId) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("planning:delivery.check")}
            title={t("planning:delivery.check")}
            disabled={!(Number(query.quantity) > 0)}
          />
        }
      >
        <CalendarCheck aria-hidden />
      </PopoverTrigger>
      <PopoverPopup className="w-80">
        <div className="p-2">
          {check.isError ? (
            <p role="alert" className="text-destructive-foreground text-sm">
              {errorText(check.error, t("planning:delivery.failed"))}
            </p>
          ) : !check.data ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : (
            <div className="space-y-3">
              <DeliveryAnswer check={check.data} />
              <DeliveryWords workspaceId={workspaceId} query={query} />
              {onUseLeadDays && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    onUseLeadDays(check.data.suggestedLeadDays);
                    setOpen(false);
                  }}
                >
                  {t("planning:delivery.useLead", {
                    count: check.data.suggestedLeadDays,
                  })}
                </Button>
              )}
            </div>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** The query once it stopped changing for a moment, so typing asks once. */
function useSettled<T>(value: T, ms = 500): T {
  const [settled, setSettled] = useState(value);
  const key = JSON.stringify(value);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key stands for the value
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return settled;
}

/**
 * The delivery check run by itself while a line is edited, for a made item
 * through the schedule's what-if when Scheduling is on. Null while Planning
 * is off, without planning:read or before there is something to check.
 */
export function useLineDeliveryCheck(
  workspaceId: string,
  query: DeliveryQuery | null,
) {
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const mayRead = useWorkspacePermission().canReadPlanning();
  const allowed = isEnabled("planning") && mayRead;
  const settled = useSettled(
    allowed && query?.itemId && Number(query.quantity) > 0 ? query : null,
  );
  const check = useDeliveryCheck(workspaceId, settled);
  return settled ? (check.data ?? null) : null;
}

/**
 * Says so when an order line's promised date can't be met, with the earliest
 * day and a way to promise that one instead. Nothing while it fits.
 */
export function PromisedDateAlert({
  workspaceId,
  query,
  onUseDate,
}: {
  workspaceId: string;
  /** With `date`: the day promised. */
  query: DeliveryQuery | null;
  onUseDate: (day: string) => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const check = useLineDeliveryCheck(workspaceId, query?.date ? query : null);
  // Late, or no date can be given at all: either way the promise is open.
  if (!check?.requestedDate || (check.date && check.fits !== false)) {
    return null;
  }
  return (
    <Alert variant="warning" className="sm:col-span-2">
      <CalendarX aria-hidden />
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {check.date
            ? t("planning:delivery.alertLate", {
                day: day(check.requestedDate),
                earliest: day(check.date),
              })
            : t("planning:delivery.alertUnknown", {
                day: day(check.requestedDate),
              })}
        </span>
        {check.date && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onUseDate(check.date as string)}
          >
            {t("planning:delivery.useDate", { day: day(check.date) })}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

/**
 * The same for a quote line, whose promise is a lead time in days: says so
 * when the days typed are fewer than it takes, with the days it does take.
 */
export function LeadTimeAlert({
  workspaceId,
  query,
  leadDays,
  onUseLeadDays,
}: {
  workspaceId: string;
  query: DeliveryQuery | null;
  /** The days typed on the line; undefined while there are none. */
  leadDays: number | undefined;
  onUseLeadDays: (days: number) => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const check = useLineDeliveryCheck(
    workspaceId,
    leadDays === undefined ? null : query,
  );
  if (
    !check?.date ||
    leadDays === undefined ||
    leadDays >= check.suggestedLeadDays
  ) {
    return null;
  }
  return (
    <Alert variant="warning" className="col-span-full">
      <CalendarX aria-hidden />
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {t("planning:delivery.alertLateDays", {
            count: leadDays,
            earliest: day(check.date),
          })}
        </span>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => onUseLeadDays(check.suggestedLeadDays)}
        >
          {t("planning:delivery.useLead", { count: check.suggestedLeadDays })}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
