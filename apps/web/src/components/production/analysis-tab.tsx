import { Link } from "@tanstack/react-router";
import { ChartNoAxesGantt } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ChartLegend from "@/components/charts/chart-legend";
import {
  EmptyState,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import type { TimeAnalysisOperation } from "@/fetchers/production/extras";
import { useTimeAnalysis } from "@/hooks/queries/production/use-extras";
import {
  CHART_SLOT_COLORS,
  fillStyle,
  strokeStyle,
} from "@/lib/charts/series-colors";
import { cn } from "@/lib/cn";
import type { ModuleTabProps } from "@/lib/module-search";

// How long each operation takes across finished orders, against plan.
// One box per operation (actual minutes: lowest, quarter, middle, three
// quarters, highest) on one shared minute scale, with the planned average
// as a tick; each row opens the orders behind it as a table.

const ACTUAL = CHART_SLOT_COLORS[0];
const PLANNED = CHART_SLOT_COLORS[1];
const DAYS = [30, 90, 180, 365] as const;
const WIDTH = 320;
const HEIGHT = 28;

/** The scale's end: the largest whisker or planned average, rounded up. */
export function scaleEnd(operations: readonly TimeAnalysisOperation[]): number {
  let top = 0;
  for (const one of operations) {
    top = Math.max(
      top,
      one.box?.max ?? 0,
      one.count > 0 ? one.plannedTotal / one.count : 0,
    );
  }
  if (top <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(top));
  return Math.ceil(top / step) * step;
}

export function AnalysisTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const [days, setDays] = useState<number>(90);
  const analysis = useTimeAnalysis(workspaceId, { days });
  const operations = analysis.data?.operations ?? [];
  const end = scaleEnd(operations);
  const minutes = (value: number) =>
    t("production:analysis.minutes", { count: value });
  return (
    <>
      <ListToolbar>
        <OptionSelect
          size="sm"
          label={t("production:analysis.period")}
          value={String(days)}
          options={DAYS.map((value) => ({
            value: String(value),
            label: t("production:analysis.lastDays", { count: value }),
          }))}
          onChange={(next) => setDays(Number(next ?? 90))}
        />
      </ListToolbar>
      {analysis.isPending ? (
        <RowsSkeleton />
      ) : analysis.isError && operations.length === 0 ? (
        <LoadError onRetry={() => void analysis.refetch()} />
      ) : operations.length === 0 ? (
        <EmptyState
          icon={<ChartNoAxesGantt aria-hidden />}
          title={t("production:analysis.emptyTitle")}
          description={t("production:analysis.emptyDescription")}
        />
      ) : (
        <section
          aria-labelledby="time-analysis-title"
          className="flex min-w-0 flex-col gap-3 px-3 py-4 sm:px-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="time-analysis-title" className="font-semibold text-sm">
              {t("production:analysis.title")}
            </h2>
            <ChartLegend
              items={[
                {
                  key: "actual",
                  label: t("production:analysis.actual"),
                  color: ACTUAL,
                },
                {
                  key: "planned",
                  label: t("production:analysis.planned"),
                  color: PLANNED,
                },
              ]}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {t("production:analysis.scale", { minutes: minutes(end) })}
          </p>
          <ul className="flex min-w-0 flex-col divide-y rounded-lg border">
            {operations.map((one) => (
              <OperationRow
                key={one.key}
                workspaceId={workspaceId}
                operation={one}
                end={end}
                minutes={minutes}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function OperationRow({
  workspaceId,
  operation,
  end,
  minutes,
}: {
  workspaceId: string;
  operation: TimeAnalysisOperation;
  end: number;
  minutes: (value: number) => string;
}) {
  const { t } = useTranslation();
  const x = (value: number) =>
    Math.max(1, Math.min(WIDTH - 1, (value / end) * WIDTH));
  const box = operation.box;
  const plannedAverage =
    operation.count > 0 ? operation.plannedTotal / operation.count : 0;
  const summary = box
    ? t("production:analysis.boxLabel", {
        name: operation.name,
        min: minutes(box.min),
        q1: minutes(box.q1),
        median: minutes(box.median),
        q3: minutes(box.q3),
        max: minutes(box.max),
        planned: minutes(Math.round(plannedAverage * 10) / 10),
      })
    : operation.name;
  return (
    <li className="min-w-0">
      <details className="group">
        <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 hover:bg-accent/50">
          <span className="min-w-0 flex-1 basis-40">
            <span className="block truncate font-medium text-sm">
              {operation.name}
            </span>
            <span className="text-muted-foreground text-xs">
              {t("production:analysis.orders", { count: operation.count })}
              {box &&
                ` · ${t("production:analysis.median", { minutes: minutes(box.median) })}`}
            </span>
          </span>
          {box && (
            <svg
              role="img"
              aria-label={summary}
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              className="h-7 w-full max-w-80 shrink-0"
              preserveAspectRatio="none"
            >
              <title>{summary}</title>
              <line
                x1={x(box.min)}
                x2={x(box.max)}
                y1={HEIGHT / 2}
                y2={HEIGHT / 2}
                className={cn("stroke-muted-foreground")}
                strokeWidth={1.5}
              />
              <rect
                x={x(box.q1)}
                y={6}
                width={Math.max(2, x(box.q3) - x(box.q1))}
                height={HEIGHT - 12}
                rx={4}
                className={ACTUAL.fill}
                style={fillStyle(ACTUAL)}
                opacity={0.85}
              />
              <line
                x1={x(box.median)}
                x2={x(box.median)}
                y1={6}
                y2={HEIGHT - 6}
                className="stroke-background"
                strokeWidth={2}
              />
              <line
                x1={x(plannedAverage)}
                x2={x(plannedAverage)}
                y1={2}
                y2={HEIGHT - 2}
                className={PLANNED.stroke}
                style={strokeStyle(PLANNED)}
                strokeWidth={2}
                strokeLinecap="round"
              />
            </svg>
          )}
        </summary>
        <div className="overflow-x-auto px-3 pb-3">
          <table className="w-full min-w-80 text-sm">
            <caption className="sr-only">
              {t("production:analysis.tableCaption", { name: operation.name })}
            </caption>
            <thead className="text-muted-foreground text-xs">
              <tr>
                <th scope="col" className="py-1 text-left font-medium">
                  {t("production:analysis.order")}
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  {t("production:analysis.planned")}
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  {t("production:analysis.actual")}
                </th>
              </tr>
            </thead>
            <tbody>
              {operation.orders.map((order) => (
                <tr key={order.workOrderId} className="border-t">
                  <td className="py-1">
                    <Link
                      className="underline-offset-2 hover:underline"
                      to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                      params={{ workspaceId, orderId: order.workOrderId }}
                    >
                      {order.workOrderNumber}
                    </Link>{" "}
                    <span className="text-muted-foreground">
                      {order.itemNumber}
                    </span>
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {minutes(order.planned)}
                  </td>
                  <td className="py-1 text-right tabular-nums">
                    {minutes(order.actual)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </li>
  );
}
