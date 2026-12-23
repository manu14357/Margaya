import { addDecimal, multiplyDecimal } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import {
  BarChart3,
  CalendarClock,
  CalendarX,
  CircleCheck,
  Download,
  Factory,
  Pencil,
  Play,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { ShiftHandover } from "@/components/ai-plant/shift-handover";
import { KpiRow, KpiTile } from "@/components/analytics/kpi-tile";
import BarChart from "@/components/charts/bar-chart";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  EmptyState,
  errorText,
  FILTER_SELECT,
  ListRowLink,
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { formatAmount } from "@/components/purchasing/price";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  exportWorkInProgress,
  type ProductionDashboard,
} from "@/fetchers/production/costs";
import {
  useProductionDashboard,
  useWorkInProgress,
} from "@/hooks/queries/production/use-costs";
import {
  CHART_SLOT_COLORS,
  SINGLE_SERIES_COLOR,
} from "@/lib/charts/series-colors";
import { formatDateMedium, formatNumber } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

const PERIODS = ["7", "30", "90", "365"] as const;

type Period = (typeof PERIODS)[number];
type Costs = NonNullable<ProductionDashboard["costs"]>;

/**
 * What is open, late and finished, what was made and lost, and where the
 * hours went; with cost:read also what open orders cost.
 */
export function DashboardTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const period = PERIODS.find((value) => value === search.view) ?? "30";
  const dashboard = useProductionDashboard(workspaceId, Number(period));
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 md:px-6 md:py-5">
      {dashboard.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t("production:dashboard.loading")}
          className="flex flex-col gap-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {["a", "b", "c", "d", "e", "f"].map((key) => (
              <Skeleton key={key} className="h-[84px] rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-72 w-full rounded-2xl" />
        </div>
      ) : dashboard.isError ? (
        <LoadError onRetry={() => void dashboard.refetch()} />
      ) : (
        <Dashboard
          workspaceId={workspaceId}
          data={dashboard.data}
          period={period}
          unit={search.kind}
          onPeriod={(view) => onSearchChange({ view })}
          onUnit={(kind) => onSearchChange({ kind })}
        />
      )}
    </div>
  );
}

function ordersLink(workspaceId: string, status: string) {
  return {
    to: "/dashboard/workspace/$workspaceId/production",
    params: { workspaceId },
    search: { tab: "orders", status },
  } as const;
}

function Dashboard({
  workspaceId,
  data,
  period,
  unit: chosenUnit,
  onPeriod,
  onUnit,
}: {
  workspaceId: string;
  data: ProductionDashboard;
  period: Period;
  unit: string | undefined;
  onPeriod: (period: string) => void;
  onUnit: (unit: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { counts, costs } = data;
  const nothing =
    Object.values(counts).every((count) => count === 0) &&
    data.finished.length + data.output.length === 0 &&
    data.hoursByWorkCenter.length === 0;
  if (nothing) {
    return (
      <EmptyState
        icon={<BarChart3 aria-hidden />}
        title={t("production:dashboard.emptyTitle")}
        description={t("production:dashboard.emptyDescription")}
      />
    );
  }

  const plain = (value: number) =>
    formatNumber(value, undefined, i18n.language);
  // A figure someone should act on opens the list it counts.
  const count = (label: string, value: number, status: string) => (
    <Link
      {...ordersLink(workspaceId, status)}
      aria-label={`${label}: ${value}`}
      className={`inline-flex min-w-8 items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${TEXT_LINK}`}
    >
      {plain(value)}
    </Link>
  );
  const tiles = [
    {
      icon: Factory,
      label: t("production:dashboard.open"),
      value: counts.open,
      status: "open",
    },
    {
      icon: CalendarX,
      label: t("production:dashboard.late"),
      value: counts.late,
      status: "late",
    },
    {
      icon: CalendarClock,
      label: t("production:dashboard.dueSoon"),
      value: counts.dueSoon,
    },
    {
      icon: Play,
      label: t("production:dashboard.running"),
      value: counts.running,
      status: "in_progress",
    },
    {
      icon: CircleCheck,
      label: t("production:dashboard.toClose"),
      value: counts.toClose,
      status: "completed",
    },
    {
      icon: Pencil,
      label: t("production:dashboard.draft"),
      value: counts.draft,
      status: "draft",
    },
  ];
  const unit = data.units.find((code) => code === chosenUnit) ?? data.units[0];

  return (
    <div className="flex flex-col gap-5">
      <KpiRow className="sm:grid-cols-3">
        {tiles.map((tile) => (
          <KpiTile
            key={tile.label}
            icon={tile.icon}
            label={tile.label}
            value={
              tile.status
                ? count(tile.label, tile.value, tile.status)
                : plain(tile.value)
            }
          />
        ))}
      </KpiRow>
      <ShiftHandover workspaceId={workspaceId} />

      <LateOrders workspaceId={workspaceId} data={data} />

      <section
        aria-labelledby="production-charts-heading"
        className="flex min-w-0 flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="production-charts-heading" className="font-semibold text-sm">
            {t("production:dashboard.production")}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {data.units.length > 1 && (
              <OptionSelect
                size="sm"
                className={FILTER_SELECT}
                label={t("production:dashboard.unit")}
                value={unit ?? null}
                onChange={(value) => value && onUnit(value)}
                options={data.units.map((value) => ({ value, label: value }))}
              />
            )}
            <OptionSelect
              size="sm"
              className={FILTER_SELECT}
              label={t("production:dashboard.period")}
              value={period}
              onChange={(value) => value && onPeriod(value)}
              options={PERIODS.map((value) => ({
                value,
                label: t("production:dashboard.days", { days: value }),
              }))}
            />
          </div>
        </div>
        <Charts data={data} unit={unit} />
      </section>

      {costs && <CostCards workspaceId={workspaceId} costs={costs} />}
    </div>
  );
}

function LateOrders({
  workspaceId,
  data,
}: {
  workspaceId: string;
  data: ProductionDashboard;
}) {
  const { t, i18n } = useTranslation();
  const quantity = useFormatQuantity();
  return (
    <RecordSection
      id="production-late"
      title={t("production:dashboard.lateTitle")}
    >
      {data.lateOrders.length === 0 ? (
        <SectionEmpty>{t("production:dashboard.nothingLate")}</SectionEmpty>
      ) : (
        <>
          <SectionList>
            {data.lateOrders.map((order) => (
              <li key={order.id}>
                <ListRowLink
                  link={
                    <Link
                      to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                      params={{ workspaceId, orderId: order.id }}
                    />
                  }
                  number={order.number}
                  title={order.item}
                  meta={
                    <MetaLine
                      parts={[
                        t("production:dashboard.done", {
                          done: quantity(order.completed),
                          quantity: quantity(order.quantity, order.unit),
                        }),
                        <span
                          key="due"
                          className="inline-flex items-center gap-1 text-destructive-foreground"
                        >
                          <CalendarX aria-hidden className="size-3.5" />
                          {formatDateMedium(order.dueDate, i18n.language)}
                        </span>,
                      ]}
                    />
                  }
                />
              </li>
            ))}
          </SectionList>
          {data.moreLateOrders && (
            <Link
              {...ordersLink(workspaceId, "late")}
              className={`self-start text-sm ${TEXT_LINK}`}
            >
              {t("production:dashboard.allLate")}
            </Link>
          )}
        </>
      )}
    </RecordSection>
  );
}

function ChartCard({
  title,
  note,
  empty,
  children,
}: {
  title: string;
  note?: string;
  /** Said instead of the chart when there is nothing to draw. */
  empty: string | false;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-3 p-4">
      <div>
        <h3 className="font-medium text-sm">{title}</h3>
        {note && !empty && (
          <p className="text-muted-foreground text-xs">{note}</p>
        )}
      </div>
      <div className="min-w-0">
        {empty ? (
          <p className="py-6 text-center text-muted-foreground text-sm">
            {empty}
          </p>
        ) : (
          children
        )}
      </div>
    </Card>
  );
}

const NO_REASON = "none";

function Charts({
  data,
  unit,
}: {
  data: ProductionDashboard;
  unit: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const quantity = useFormatQuantity();
  const locale = i18n.resolvedLanguage;
  const pieces = (value: number) =>
    formatNumber(value, { maximumFractionDigits: 3 }, i18n.language);
  // "12 Jun" under a bar; the tooltip says the whole date or week.
  const dayName = (day: string) =>
    new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
  const dayTitle = (day: string) => {
    const date = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(`${day}T00:00:00Z`));
    return data.bucketUnit === "week"
      ? t("production:dashboard.weekOf", { date })
      : date;
  };

  const finished = new Map(data.finished.map((row) => [row.bucket, row]));
  const output = new Map(
    data.output
      .filter((row) => row.unit === unit)
      .map((row) => [row.bucket, Number(row.quantity)]),
  );
  const scrap = data.scrapByReason.filter((row) => row.unit === unit);
  const reasonOf = (key: string) =>
    scrap.find((row) => (row.reasonId ?? NO_REASON) === key)?.reason ??
    t("production:dashboard.noReason");
  const stops = data.stopsByReason;
  const briefStops = stops.every(({ seconds }) => seconds < 3600);
  const stopName = (key: string) => {
    const row = stops.find(({ reason }) => (reason ?? NO_REASON) === key);
    return t("production:dashboard.stopsOf", {
      reason: row?.reason ?? t("production:dashboard.noReason"),
      count: row?.stops ?? 0,
    });
  };
  const hours = data.hoursByWorkCenter.map((row) => ({
    key: row.workCenterId ?? NO_REASON,
    name: row.name ?? t("production:dashboard.noWorkCenter"),
    people: row.labourSeconds / 3600,
    machines: row.machineSeconds / 3600,
  }));
  // A shop's first minutes would all read as 0 hours.
  const few = hours.every(({ people, machines }) => people + machines < 1);
  const inHours = (value: number) =>
    formatNumber(value, { maximumFractionDigits: few ? 2 : 1 }, i18n.language);
  const nameOf = (key: string) =>
    hours.find((row) => row.key === key)?.name ?? "";
  const [first, second, third] = CHART_SLOT_COLORS;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title={t("production:dashboard.finished")}
        note={t("production:dashboard.finishedNote")}
        empty={
          data.finished.length === 0 && t("production:dashboard.noFinished")
        }
      >
        <BarChart
          height={220}
          startAtEnd
          stacked
          ariaLabel={t("production:dashboard.finished")}
          totalLabel={t("production:dashboard.finishedTotal")}
          data={data.buckets.map((key) => {
            const row = finished.get(key);
            const onTime = row?.onTime ?? 0;
            const late = row?.late ?? 0;
            return { key, value: onTime + late, cells: { onTime, late } };
          })}
          series={[
            {
              key: "onTime",
              label: t("production:dashboard.onTime"),
              color: first ?? SINGLE_SERIES_COLOR,
            },
            {
              key: "late",
              label: t("production:dashboard.finishedLate"),
              color: second ?? SINGLE_SERIES_COLOR,
            },
          ]}
          valueFormatter={pieces}
          categoryLabel={dayName}
          tooltipTitle={dayTitle}
        />
      </ChartCard>
      <ChartCard
        title={t("production:dashboard.output")}
        note={t("production:dashboard.outputNote", { unit })}
        empty={output.size === 0 && t("production:dashboard.noOutput")}
      >
        <BarChart
          height={220}
          startAtEnd
          showLegend={false}
          ariaLabel={t("production:dashboard.output")}
          data={data.buckets.map((key) => ({
            key,
            value: output.get(key) ?? 0,
          }))}
          series={[
            {
              key: "good",
              label: t("production:dashboard.output"),
              color: SINGLE_SERIES_COLOR,
            },
          ]}
          valueFormatter={pieces}
          categoryLabel={dayName}
          tooltipTitle={dayTitle}
        />
      </ChartCard>
      <ChartCard
        title={t("production:dashboard.scrap")}
        note={t("production:dashboard.scrapNote", { unit })}
        empty={scrap.length === 0 && t("production:dashboard.noScrap")}
      >
        <BarChart
          orientation="horizontal"
          showLegend={false}
          ariaLabel={t("production:dashboard.scrap")}
          data={scrap.map((row) => ({
            key: row.reasonId ?? NO_REASON,
            value: Number(row.quantity),
          }))}
          series={[
            {
              key: "scrap",
              label: t("production:dashboard.scrap"),
              color: SINGLE_SERIES_COLOR,
            },
          ]}
          valueFormatter={(value) => quantity(String(value))}
          categoryLabel={reasonOf}
        />
      </ChartCard>
      <ChartCard
        title={t("production:dashboard.stops")}
        note={t("production:dashboard.stopsNote")}
        empty={stops.length === 0 && t("production:dashboard.noStops")}
      >
        <BarChart
          orientation="horizontal"
          showLegend={false}
          ariaLabel={t("production:dashboard.stops")}
          data={stops.map((row) => ({
            key: row.reason ?? NO_REASON,
            value: row.seconds / 3600,
          }))}
          series={[
            {
              key: "stops",
              label: t("production:dashboard.stops"),
              color: SINGLE_SERIES_COLOR,
            },
          ]}
          valueFormatter={(value) =>
            t("production:dashboard.hoursValue", {
              hours: formatNumber(
                value,
                { maximumFractionDigits: briefStops ? 2 : 1 },
                i18n.language,
              ),
            })
          }
          categoryLabel={stopName}
        />
      </ChartCard>
      <ChartCard
        title={t("production:dashboard.hours")}
        note={[
          t("production:dashboard.hoursNote"),
          data.moreWorkCenters &&
            t("production:dashboard.topOnly", { top: hours.length }),
        ]
          .filter(Boolean)
          .join(" ")}
        empty={hours.length === 0 && t("production:dashboard.noHours")}
      >
        <BarChart
          orientation="horizontal"
          stacked
          ariaLabel={t("production:dashboard.hours")}
          totalLabel={t("production:dashboard.finishedTotal")}
          data={hours.map(({ key, people, machines }) => ({
            key,
            value: people + machines,
            cells: { people, machines },
          }))}
          series={[
            {
              key: "people",
              label: t("production:dashboard.people"),
              color: first ?? SINGLE_SERIES_COLOR,
            },
            {
              key: "machines",
              label: t("production:dashboard.machines"),
              color: third ?? SINGLE_SERIES_COLOR,
            },
          ]}
          valueFormatter={(value) =>
            t("production:dashboard.hoursValue", { hours: inHours(value) })
          }
          categoryLabel={nameOf}
        />
      </ChartCard>
    </div>
  );
}

const CHARGED = [
  "labour",
  "machine",
  "overhead",
  "material",
  "outside",
  "other",
] as const;

/** Money, one currency at a time: two are never added. */
function CostCards({
  workspaceId,
  costs,
}: {
  workspaceId: string;
  costs: Costs;
}) {
  const { t, i18n } = useTranslation();
  const currencies = [
    ...new Set(
      [...costs.inProgress, ...costs.byKind].map((row) => row.currency),
    ),
  ];
  const [chosen, setChosen] = useState<string | null>(null);
  const currency =
    currencies.find((value) => value === chosen) ?? currencies[0];
  const kindLabels = {
    labour: t("production:costs.kinds.labour"),
    machine: t("production:costs.kinds.machine"),
    overhead: t("production:costs.kinds.overhead"),
    material: t("production:costs.kinds.material"),
    outside: t("production:costs.kinds.outside"),
    other: t("production:costs.kinds.other"),
  };
  const of = (kind: Costs["byKind"][number]["kind"]) =>
    costs.byKind.find((row) => row.currency === currency && row.kind === kind)
      ?.amount ?? "0";
  const money = (value: string) =>
    currency ? formatAmount(value, currency, i18n.resolvedLanguage) : "";
  // What leaves an order is below zero in its ledger.
  const out = (value: string) => money(multiplyDecimal(value, "-1", 4));
  const charged = CHARGED.reduce(
    (sum, kind) => addDecimal(sum, of(kind), 4),
    "0",
  );
  const held = costs.inProgress.find((row) => row.currency === currency);
  const bars = CHARGED.map((kind) => ({
    key: kind,
    value: Number(of(kind)),
  })).filter((row) => row.value > 0);

  return (
    <section
      aria-labelledby="production-costs-heading"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="production-costs-heading" className="font-semibold text-sm">
          {t("production:dashboard.costs")}
        </h2>
        {currencies.length > 1 && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("production:dashboard.currency")}
            value={currency ?? null}
            onChange={setChosen}
            options={currencies.map((value) => ({ value, label: value }))}
          />
        )}
      </div>
      {!currency ? (
        <SectionEmpty>{t("production:dashboard.noCosts")}</SectionEmpty>
      ) : (
        <>
          <KpiRow>
            <KpiTile
              label={t("production:dashboard.inProgress")}
              value={money(held?.amount ?? "0")}
              detail={t("production:dashboard.inProgressDetail", {
                count: held?.orders ?? 0,
              })}
            />
            <KpiTile
              label={t("production:dashboard.charged")}
              value={money(charged)}
            />
            <KpiTile
              label={t("production:dashboard.toStock")}
              value={out(of("output"))}
            />
            <KpiTile
              label={t("production:dashboard.variance")}
              value={out(of("variance"))}
            />
            {Number(of("write_off")) !== 0 && (
              <KpiTile
                label={t("production:dashboard.writtenOff")}
                value={out(of("write_off"))}
              />
            )}
          </KpiRow>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <ChartCard
              title={t("production:dashboard.chargedByKind")}
              note={t("production:dashboard.chargedNote")}
              empty={bars.length === 0 && t("production:dashboard.noCosts")}
            >
              <BarChart
                orientation="horizontal"
                showLegend={false}
                ariaLabel={t("production:dashboard.chargedByKind")}
                data={bars}
                series={[
                  {
                    key: "amount",
                    label: t("production:dashboard.charged"),
                    color: SINGLE_SERIES_COLOR,
                  },
                ]}
                valueFormatter={(value) =>
                  new Intl.NumberFormat(i18n.resolvedLanguage, {
                    style: "currency",
                    currency,
                    ...(value >= 100_000
                      ? { notation: "compact", maximumFractionDigits: 1 }
                      : Number.isInteger(value) && {
                          maximumFractionDigits: 0,
                        }),
                  }).format(value)
                }
                categoryLabel={(key) =>
                  kindLabels[key as keyof typeof kindLabels]
                }
              />
            </ChartCard>
            <InProgress workspaceId={workspaceId} />
          </div>
        </>
      )}
    </section>
  );
}

/** The orders that still hold cost, the most expensive first. */
function InProgress({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const query = useWorkInProgress(workspaceId, true);
  const [exporting, setExporting] = useState(false);
  const orders = query.data?.pages.flatMap((page) => page.orders) ?? [];
  const download = async () => {
    setExporting(true);
    try {
      const file = await exportWorkInProgress(workspaceId);
      saveFile(file.blob, file.fileName);
      if (file.truncated) toast.warning(t("production:dashboard.exportCut"));
    } catch (caught) {
      toast.error(errorText(caught, t("production:dashboard.exportError")));
    } finally {
      setExporting(false);
    }
  };
  return (
    <Card className="min-w-0 gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="font-medium text-sm">
            {t("production:dashboard.wip")}
          </h3>
          <p className="text-muted-foreground text-xs">
            {t("production:dashboard.wipNote")}
          </p>
        </div>
        {orders.length > 0 && (
          <Button
            variant="outline"
            size="xs"
            loading={exporting}
            onClick={() => void download()}
          >
            <Download aria-hidden />
            {t("production:dashboard.export")}
          </Button>
        )}
      </div>
      {query.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : orders.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground text-sm">
          {t("production:dashboard.wipEmpty")}
        </p>
      ) : (
        <>
          <SectionList>
            {orders.map((order) => {
              const money = (value: string) =>
                formatAmount(value, order.currency, i18n.resolvedLanguage);
              const time = addDecimal(
                addDecimal(order.labour, order.machine, 4),
                order.overhead,
                4,
              );
              return (
                <li key={`${order.id}:${order.currency}`}>
                  <Link
                    to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
                    params={{ workspaceId, orderId: order.id }}
                    className="flex items-center gap-3 px-3 py-2 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium text-[13px]">
                        <span className="me-2 font-mono font-normal text-[11px] text-muted-foreground">
                          {order.number}
                        </span>
                        {order.item}
                      </span>
                      <MetaLine
                        parts={[
                          Number(time) !== 0 &&
                            t("production:dashboard.wipTime", {
                              amount: money(time),
                            }),
                          Number(order.material) !== 0 &&
                            t("production:dashboard.wipMaterial", {
                              amount: money(order.material),
                            }),
                          Number(order.other) !== 0 &&
                            t("production:dashboard.wipOther", {
                              amount: money(order.other),
                            }),
                          Number(order.movedToStock) !== 0 &&
                            t("production:dashboard.wipStock", {
                              amount: money(order.movedToStock),
                            }),
                        ]}
                      />
                    </span>
                    <span className="shrink-0 font-medium text-[13px] tabular-nums">
                      {money(order.inProgress)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </SectionList>
          {query.hasNextPage && (
            <Button
              variant="ghost"
              size="xs"
              className="self-start"
              loading={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {t("production:dashboard.more")}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}
