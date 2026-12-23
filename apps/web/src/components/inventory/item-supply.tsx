import { Link } from "@tanstack/react-router";
import { CalendarClock } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import BarChart from "@/components/charts/bar-chart";
import {
  ListRowLink,
  ListRows,
  LoadError,
  MetaLine,
  RecordSection,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import type { ItemStockSupply } from "@/fetchers/inventory/stock";
import { useItemStockSupply } from "@/hooks/queries/inventory/use-stock";
import { SINGLE_SERIES_COLOR } from "@/lib/charts/series-colors";
import { formatCalendarDate } from "@/lib/recurrence";
import { useFormatQuantity } from "./quantity";

// "Supply and demand" on the item's stock panel: how fast it is used, how
// long what is available lasts, what is on order and promised out, and use
// per week. A figure the reader may not see is left out (the API sends null).

function Figure({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string | false;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-card px-3 py-2">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-base tabular-nums">{value}</dd>
      {detail && (
        <dd className="text-muted-foreground text-xs tabular-nums">{detail}</dd>
      )}
    </div>
  );
}

/** The figures as tiles; order figures only when the API sent them. */
export function SupplyFigures({
  data,
  unit,
}: {
  data: ItemStockSupply;
  unit: string;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const optional: [string, string | null][] = [
    [t("inventory:stock.supply.onOrderLabel"), data.onOrder],
    [t("inventory:stock.supply.onWorkOrdersLabel"), data.onWorkOrders],
    [t("inventory:stock.supply.onSalesOrdersLabel"), data.onSalesOrders],
    [t("inventory:stock.supply.forecastLabel"), data.forecast],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
      <Figure
        label={t("inventory:stock.supply.coverLabel")}
        value={
          data.daysOfCover === null
            ? "–"
            : t("inventory:stock.supply.days", { count: data.daysOfCover })
        }
        detail={data.daysOfCover === null && t("inventory:stock.supply.noUse")}
      />
      <Figure
        label={t("inventory:stock.supply.perDay30Label")}
        value={format(data.perDay30, unit)}
        detail={t("inventory:stock.supply.usedIn", {
          quantity: format(data.used30, unit),
          count: 30,
        })}
      />
      <Figure
        label={t("inventory:stock.supply.perDay90Label")}
        value={format(data.perDay90, unit)}
        detail={t("inventory:stock.supply.usedIn", {
          quantity: format(data.used90, unit),
          count: 90,
        })}
      />
      {optional.map(([label, value]) =>
        value === null ? null : (
          <Figure key={label} label={label} value={format(value, unit)} />
        ),
      )}
    </dl>
  );
}

function UsageChart({ data, unit }: { data: ItemStockSupply; unit: string }) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const day = (value: string) => formatCalendarDate(value, i18n.language);
  const total = data.weeks.reduce((sum, week) => sum + Number(week.used), 0);
  const average = total / Math.max(1, data.weeks.length);
  return (
    <BarChart
      height={180}
      ariaLabel={t("inventory:stock.supply.chart", {
        quantity: format(String(Math.round(total * 1000) / 1000), unit),
      })}
      showLegend={false}
      data={data.weeks.map((week) => ({
        key: week.start,
        value: Number(week.used),
      }))}
      series={[
        {
          key: "value",
          label: t("inventory:stock.supply.used"),
          color: SINGLE_SERIES_COLOR,
        },
      ]}
      valueFormatter={(value) => format(String(value))}
      categoryLabel={(key) =>
        new Intl.DateTimeFormat(i18n.language, {
          day: "numeric",
          month: "short",
        }).format(new Date(`${key}T00:00:00`))
      }
      categoryLabelWidth={44}
      tooltipTitle={(key) =>
        t("inventory:stock.supply.weekOf", { date: day(key) })
      }
      referenceLine={
        average > 0
          ? {
              value: average,
              label: t("inventory:stock.supply.average"),
            }
          : undefined
      }
    />
  );
}

/** The supply and demand section of one item's stock panel. */
export function ItemSupplySection({
  workspaceId,
  itemId,
  unit,
}: {
  workspaceId: string;
  itemId: string;
  unit: string;
}) {
  const { t, i18n } = useTranslation();
  const format = useFormatQuantity();
  const headingId = useId();
  const supply = useItemStockSupply(workspaceId, itemId);
  const data = supply.data;
  return (
    <RecordSection id={headingId} title={t("inventory:stock.supply.title")}>
      {supply.isPending ? (
        <RowsSkeleton rows={2} />
      ) : !data ? (
        <LoadError onRetry={() => void supply.refetch()} />
      ) : (
        <div className="flex min-w-0 flex-col gap-3">
          <SupplyFigures data={data} unit={unit} />
          <div className="rounded-md border border-border bg-card px-3 py-2">
            <p className="mb-1 text-muted-foreground text-xs">
              {t("inventory:stock.supply.perWeek")}
            </p>
            <UsageChart data={data} unit={unit} />
          </div>
          {data.incoming && data.incoming.length > 0 && (
            <div className="flex flex-col gap-1">
              <p className="text-muted-foreground text-xs">
                {t("inventory:stock.supply.incoming")}
              </p>
              <div className="overflow-hidden rounded-md border bg-card [&>ul]:border-b-0">
                <ListRows label={t("inventory:stock.supply.incoming")}>
                  {data.incoming.map((line) => (
                    <li key={`${line.orderId}-${line.dueDate ?? ""}`}>
                      <ListRowLink
                        link={
                          <Link
                            to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
                            params={{ workspaceId, orderId: line.orderId }}
                          />
                        }
                        number={line.number}
                        title={line.supplierName}
                        meta={
                          <MetaLine
                            parts={[
                              line.dueDate &&
                                (line.late ? (
                                  <span
                                    key="due"
                                    className="inline-flex items-center gap-1 text-destructive-foreground"
                                  >
                                    <CalendarClock
                                      aria-hidden
                                      className="size-3.5"
                                    />
                                    {t("inventory:stock.supply.late", {
                                      date: formatCalendarDate(
                                        line.dueDate,
                                        i18n.language,
                                      ),
                                    })}
                                  </span>
                                ) : (
                                  t("inventory:stock.supply.due", {
                                    date: formatCalendarDate(
                                      line.dueDate,
                                      i18n.language,
                                    ),
                                  })
                                )),
                              <span key="quantity" className="tabular-nums">
                                {format(line.quantity, unit)}
                              </span>,
                            ]}
                          />
                        }
                      />
                    </li>
                  ))}
                </ListRows>
              </div>
            </div>
          )}
        </div>
      )}
    </RecordSection>
  );
}
