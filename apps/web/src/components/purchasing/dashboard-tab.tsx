import { Link } from "@tanstack/react-router";
import {
  BarChart3,
  CalendarClock,
  CalendarX,
  CircleHelp,
  PackageOpen,
  Pencil,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { KpiRow, KpiTile } from "@/components/analytics/kpi-tile";
import BarChart from "@/components/charts/bar-chart";
import {
  EmptyState,
  FILTER_SELECT,
  ListRowLink,
  LoadError,
  MetaLine,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { PurchasingDashboard } from "@/fetchers/purchasing/orders";
import { usePurchasingDashboard } from "@/hooks/queries/purchasing/use-orders";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { SINGLE_SERIES_COLOR } from "@/lib/charts/series-colors";
import { formatNumber } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import { DueDay, useLineQuantity } from "./order-ui";
import { formatAmount } from "./price";
import { orderLink } from "./quote-ui";
import { supplierLink, TEXT_LINK } from "./supplier-ui";

const MONTHS = ["3", "6", "12", "24"] as const;
const TOP_SUPPLIERS = 10;

/** The currencies spent in, the one with the most orders first. */
export function spendCurrencies(
  data: Pick<PurchasingDashboard, "spendByMonth" | "openValue">,
): string[] {
  const orders = new Map<string, number>();
  for (const row of data.openValue ?? []) orders.set(row.currency, 0);
  for (const row of data.spendByMonth ?? []) {
    orders.set(row.currency, (orders.get(row.currency) ?? 0) + row.orders);
  }
  return [...orders]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([currency]) => currency);
}

/** Open and late orders, then what was spent, one currency at a time. */
export function DashboardTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const months = MONTHS.find((value) => value === search.view) ?? "12";
  const dashboard = usePurchasingDashboard(workspaceId, Number(months));
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 md:px-6 md:py-5">
      {dashboard.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t("purchasing:dashboard.loading")}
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
          months={months}
          currency={search.kind}
          onMonths={(view) => onSearchChange({ view })}
          onCurrency={(kind) => onSearchChange({ kind })}
        />
      )}
    </div>
  );
}

function ChartCard({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-3 p-4">
      <div>
        <h2 className="font-medium text-sm">{title}</h2>
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
      </div>
      <div className="min-w-0">{children}</div>
    </Card>
  );
}

function Dashboard({
  workspaceId,
  data,
  months,
  currency: chosen,
  onMonths,
  onCurrency,
}: {
  workspaceId: string;
  data: PurchasingDashboard;
  months: string;
  currency: string | undefined;
  onMonths: (months: string) => void;
  onCurrency: (currency: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { canReadSuppliers } = useWorkspacePermission();
  const { counts } = data;
  const currencies = spendCurrencies(data);
  const currency =
    currencies.find((value) => value === chosen) ?? currencies[0];

  // A figure someone should act on opens the list it counts.
  const count = (label: string, value: number, status: string) => (
    <Link
      to="/dashboard/workspace/$workspaceId/purchasing"
      params={{ workspaceId }}
      search={{ tab: "orders", status }}
      aria-label={`${label}: ${value}`}
      className={`inline-flex min-w-8 items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${TEXT_LINK}`}
    >
      {formatNumber(value, undefined, i18n.language)}
    </Link>
  );
  const nothing =
    counts.open + counts.draft + counts.inApproval === 0 &&
    (data.spendByMonth ?? []).length === 0;
  if (nothing) {
    return (
      <EmptyState
        icon={<BarChart3 aria-hidden />}
        title={t("purchasing:dashboard.emptyTitle")}
        description={t("purchasing:dashboard.emptyDescription")}
      />
    );
  }

  const openValue = data.openValue?.find((row) => row.currency === currency);
  return (
    <div className="flex flex-col gap-4">
      <KpiRow className="sm:grid-cols-3">
        <KpiTile
          icon={PackageOpen}
          label={t("purchasing:dashboard.open")}
          value={count(t("purchasing:dashboard.open"), counts.open, "open")}
        />
        <KpiTile
          icon={CalendarX}
          label={t("purchasing:dashboard.late")}
          value={count(t("purchasing:dashboard.late"), counts.late, "late")}
        />
        <KpiTile
          icon={CalendarClock}
          label={t("purchasing:dashboard.dueSoon")}
          value={formatNumber(counts.dueSoon, undefined, i18n.language)}
        />
        <KpiTile
          icon={CircleHelp}
          label={t("purchasing:dashboard.unconfirmed")}
          value={formatNumber(counts.unconfirmed, undefined, i18n.language)}
        />
        <KpiTile
          icon={Pencil}
          label={t("purchasing:dashboard.draft")}
          value={count(t("purchasing:dashboard.draft"), counts.draft, "draft")}
        />
        <KpiTile
          icon={ShieldCheck}
          label={t("purchasing:dashboard.inApproval")}
          value={count(
            t("purchasing:dashboard.inApproval"),
            counts.inApproval,
            "in_approval",
          )}
        />
      </KpiRow>

      <LateLines workspaceId={workspaceId} data={data} />

      {data.pricesHidden ? (
        <p className="text-muted-foreground text-sm">
          {t("purchasing:dashboard.pricesHidden")}
        </p>
      ) : (
        <section
          aria-labelledby="purchasing-spend-heading"
          className="flex min-w-0 flex-col gap-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="purchasing-spend-heading" className="font-semibold text-sm">
              {t("purchasing:dashboard.spend")}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5">
              {currencies.length > 1 && (
                <OptionSelect
                  size="sm"
                  className={FILTER_SELECT}
                  label={t("purchasing:dashboard.currency")}
                  value={currency ?? null}
                  onChange={(value) => value && onCurrency(value)}
                  options={currencies.map((value) => ({
                    value,
                    label: value,
                  }))}
                />
              )}
              <OptionSelect
                size="sm"
                className={FILTER_SELECT}
                label={t("purchasing:dashboard.period")}
                value={months}
                onChange={(value) => value && onMonths(value)}
                options={MONTHS.map((value) => ({
                  value,
                  label: t("purchasing:dashboard.months", {
                    count: Number(value),
                  }),
                }))}
              />
            </div>
          </div>
          {openValue && currency && (
            <p className="inline-flex items-center gap-1.5 text-muted-foreground text-sm">
              <Wallet aria-hidden className="size-3.5 shrink-0" />
              {t("purchasing:dashboard.openValue", {
                amount: formatAmount(
                  openValue.total,
                  currency,
                  i18n.resolvedLanguage,
                ),
              })}
            </p>
          )}
          <Spend
            workspaceId={workspaceId}
            data={data}
            currency={currency}
            linkSuppliers={canReadSuppliers()}
          />
        </section>
      )}
    </div>
  );
}

function LateLines({
  workspaceId,
  data,
}: {
  workspaceId: string;
  data: PurchasingDashboard;
}) {
  const { t } = useTranslation();
  const quantity = useLineQuantity();
  return (
    <section
      aria-labelledby="purchasing-late-heading"
      className="flex min-w-0 flex-col gap-2"
    >
      <h2 id="purchasing-late-heading" className="font-semibold text-sm">
        {t("purchasing:dashboard.lateLines")}
      </h2>
      {data.lateLines.length === 0 ? (
        <p className="rounded-md border border-border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
          {t("purchasing:dashboard.nothingLate")}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card">
            {data.lateLines.map((line) => (
              <li key={line.id}>
                <ListRowLink
                  link={orderLink(workspaceId, line.order.id)}
                  number={line.order.number}
                  title={line.description}
                  meta={
                    <MetaLine
                      parts={[
                        <span
                          key="supplier"
                          className="sm:max-w-44 sm:truncate xl:max-w-none"
                          title={line.supplier.name}
                        >
                          {line.supplier.name}
                        </span>,
                        t("purchasing:dashboard.toCome", {
                          quantity: quantity(
                            line.outstandingQuantity,
                            line.unitCode,
                          ),
                        }),
                        <DueDay key="due" dueDate={line.dueDate} late />,
                      ]}
                    />
                  }
                />
              </li>
            ))}
          </ul>
          {data.moreLateLines && (
            <Link
              to="/dashboard/workspace/$workspaceId/purchasing"
              params={{ workspaceId }}
              search={{ tab: "orders", status: "late", sort: "due" }}
              className={`self-start text-sm ${TEXT_LINK}`}
            >
              {t("purchasing:dashboard.allLate")}
            </Link>
          )}
        </>
      )}
    </section>
  );
}

function Spend({
  workspaceId,
  data,
  currency,
  linkSuppliers,
}: {
  workspaceId: string;
  data: PurchasingDashboard;
  currency: string | undefined;
  linkSuppliers: boolean;
}) {
  const { t, i18n } = useTranslation();
  const monthRows = (data.spendByMonth ?? []).filter(
    (row) => row.currency === currency,
  );
  const suppliers = (data.spendBySupplier ?? []).filter(
    (row) => row.currency === currency,
  );
  if (!currency || monthRows.length === 0) {
    return (
      <p className="rounded-md border border-border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
        {t("purchasing:dashboard.noSpend")}
      </p>
    );
  }
  const exact = (value: string) =>
    formatAmount(value, currency, i18n.resolvedLanguage);
  // The axis and the bar ends: "$1.2K". The tooltip header has the total.
  const short = (value: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  // Past a year the same month comes twice, so the axis says which one.
  const twice = data.months.length > 12;
  const monthName = (month: string, long = false) =>
    new Intl.DateTimeFormat(i18n.resolvedLanguage, {
      month: long ? "long" : "short",
      ...(long
        ? { year: "numeric" as const }
        : twice
          ? { year: "2-digit" as const }
          : {}),
      timeZone: "UTC",
    }).format(new Date(`${month}-01T00:00:00Z`));
  const monthOf = (key: string) => monthRows.find((row) => row.month === key);
  const supplierOf = (key: string) =>
    suppliers.find((row) => row.supplierId === key);
  const orders = (row: { orders: number; total: string } | undefined) =>
    row
      ? t("purchasing:dashboard.orders", {
          count: row.orders,
          amount: exact(row.total),
        })
      : "";
  const series = [
    {
      key: "total",
      label: t("purchasing:dashboard.spend"),
      color: SINGLE_SERIES_COLOR,
    },
  ];
  const shown = suppliers.slice(0, TOP_SUPPLIERS);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartCard
        title={t("purchasing:dashboard.byMonth")}
        note={t("purchasing:dashboard.spendNote")}
      >
        <BarChart
          height={240}
          ariaLabel={t("purchasing:dashboard.byMonth")}
          showLegend={false}
          data={data.months.map((month) => ({
            key: month,
            value: Number(monthOf(month)?.total ?? 0),
          }))}
          series={series}
          valueFormatter={short}
          categoryLabel={(key) => monthName(key)}
          categoryLabelWidth={twice ? 48 : 36}
          tooltipTitle={(key) =>
            [monthName(key, true), orders(monthOf(key))]
              .filter(Boolean)
              .join(" · ")
          }
        />
      </ChartCard>
      <ChartCard
        title={t("purchasing:dashboard.bySupplier")}
        note={
          suppliers.length > shown.length
            ? t("purchasing:dashboard.topSuppliers", { count: shown.length })
            : undefined
        }
      >
        <BarChart
          orientation="horizontal"
          ariaLabel={t("purchasing:dashboard.bySupplier")}
          showLegend={false}
          data={shown.map((row) => ({
            key: row.supplierId,
            value: Number(row.total),
          }))}
          series={series}
          valueFormatter={short}
          categoryLabel={(key) => {
            const name = supplierOf(key)?.name ?? "";
            return (
              <span className="truncate" title={name}>
                {linkSuppliers ? supplierLink(workspaceId, key, name) : name}
              </span>
            );
          }}
          tooltipTitle={(key) =>
            [supplierOf(key)?.name, orders(supplierOf(key))]
              .filter(Boolean)
              .join(" · ")
          }
        />
      </ChartCard>
    </div>
  );
}
