import { addDecimal } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import {
  BarChart3,
  CalendarX,
  FileDown,
  PackageOpen,
  Pencil,
  ReceiptText,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { KpiRow, KpiTile } from "@/components/analytics/kpi-tile";
import BarChart from "@/components/charts/bar-chart";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  EmptyState,
  FILTER_SELECT,
  ListRowLink,
  LoadError,
  MetaLine,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { formatAmount } from "@/components/purchasing/price";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { SalesDashboard } from "@/fetchers/sales/orders";
import { useSalesDashboard } from "@/hooks/queries/sales/use-sales-orders";
import { SINGLE_SERIES_COLOR } from "@/lib/charts/series-colors";
import { formatDateMedium, formatNumber } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import { saveFile } from "@/lib/save-file";
import { PromisedDay, salesOrderLink } from "./order-ui";
import { SalesOrderStatusBadge } from "./status";

const MONTHS = ["3", "6", "12", "24"] as const;

/** The currencies sold in, the one with the most months first. */
export function salesCurrencies(
  data: Pick<
    SalesDashboard,
    "openValue" | "shippedByMonth" | "invoicedByMonth"
  >,
): string[] {
  const months = new Map<string, number>();
  for (const row of data.openValue ?? []) months.set(row.currency, 0);
  for (const row of [
    ...(data.shippedByMonth ?? []),
    ...(data.invoicedByMonth ?? []),
  ]) {
    months.set(row.currency, (months.get(row.currency) ?? 0) + 1);
  }
  return [...months]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([currency]) => currency);
}

const csvCell = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/**
 * The month figures as CSV: shipped and invoiced per month and currency,
 * the amounts as the API wrote them (no thousands separators).
 */
export function dashboardCsv(
  data: Pick<SalesDashboard, "months" | "shippedByMonth" | "invoicedByMonth">,
  header: readonly string[],
): string {
  const keyOf = (month: string, currency: string) => `${month}|${currency}`;
  const shipped = new Map(
    (data.shippedByMonth ?? []).map((row) => [
      keyOf(row.month, row.currency),
      row.total,
    ]),
  );
  const invoiced = new Map(
    (data.invoicedByMonth ?? []).map((row) => [
      keyOf(row.month, row.currency),
      row.total,
    ]),
  );
  const currencies = [
    ...new Set(
      [...(data.shippedByMonth ?? []), ...(data.invoicedByMonth ?? [])].map(
        (row) => row.currency,
      ),
    ),
  ].sort();
  const rows = data.months.flatMap((month) =>
    currencies.map((currency) => [
      month,
      currency,
      shipped.get(keyOf(month, currency)) ?? "0",
      invoiced.get(keyOf(month, currency)) ?? "0",
    ]),
  );
  return [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

/** The choice that adds every currency up in the company's own. */
export const IN_COMPANY = "company";

/**
 * The same figures in the company currency, at the rate each document
 * kept. A currency without a rate is left out and named, never guessed.
 */
export function companyFigures(
  data: Pick<
    SalesDashboard,
    "companyCurrency" | "openValue" | "shippedByMonth" | "invoicedByMonth"
  >,
) {
  const currency = data.companyCurrency;
  const noRate = new Set<string>();
  const known = <Row extends { currency: string; companyTotal: string | null }>(
    rows: readonly Row[],
  ) =>
    rows.flatMap((row) => {
      if (row.companyTotal !== null) return [{ ...row, sum: row.companyTotal }];
      noRate.add(row.currency);
      return [];
    });
  const monthly = (rows: SalesDashboard["shippedByMonth"]) => {
    if (!rows) return null;
    const months = new Map<string, string>();
    for (const row of known(rows)) {
      months.set(row.month, addDecimal(months.get(row.month) ?? "0", row.sum));
    }
    return [...months].map(([month, total]) => ({
      month,
      currency,
      total,
      companyTotal: total,
    }));
  };
  const open = data.openValue && known(data.openValue);
  const total = (open ?? []).reduce(
    (sum, row) => addDecimal(sum, row.sum),
    "0",
  );
  return {
    openValue: open?.length
      ? { currency, total, companyTotal: total }
      : undefined,
    shippedByMonth: monthly(data.shippedByMonth),
    invoicedByMonth: monthly(data.invoicedByMonth),
    noRate: [...noRate].sort(),
  };
}

/** What has to leave, what is late, then what was sold and billed. */
export function DashboardTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const months = MONTHS.find((value) => value === search.view) ?? "12";
  const customerId = search.customerId || undefined;
  const dashboard = useSalesDashboard(workspaceId, Number(months), customerId);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 md:px-6 md:py-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <CustomerPicker
          workspaceId={workspaceId}
          size="sm"
          className="w-full sm:w-64"
          label={t("sales:dashboard.customer")}
          noneLabel={t("sales:dashboard.allCustomers")}
          value={customerId ?? null}
          onChange={(next) => onSearchChange({ customerId: next ?? "" })}
        />
      </div>
      {dashboard.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t("sales:dashboard.loading")}
          className="flex flex-col gap-4"
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {["a", "b", "c", "d", "e"].map((key) => (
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

function Dashboard({
  workspaceId,
  data,
  months,
  currency: chosen,
  onMonths,
  onCurrency,
}: {
  workspaceId: string;
  data: SalesDashboard;
  months: string;
  currency: string | undefined;
  onMonths: (months: string) => void;
  onCurrency: (currency: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { counts, funnel } = data;
  const currencies = salesCurrencies(data);
  // Offered as soon as something was sold in another currency.
  const foreign = currencies.some((value) => value !== data.companyCurrency);
  const company =
    foreign && chosen === IN_COMPANY ? companyFigures(data) : null;
  const currency = company
    ? data.companyCurrency
    : (currencies.find((value) => value === chosen) ?? currencies[0]);
  const number = (value: number) =>
    formatNumber(value, undefined, i18n.language);

  const nothing =
    counts.toShip +
      counts.draft +
      counts.inApproval +
      (counts.toInvoice ?? 0) +
      funnel.orders +
      (funnel.quotes
        ? funnel.quotes.opportunities +
          funnel.quotes.waiting +
          funnel.quotes.won +
          funnel.quotes.lost
        : 0) ===
      0 && currencies.length === 0;
  if (nothing) {
    return (
      <EmptyState
        icon={<BarChart3 aria-hidden />}
        title={t("sales:dashboard.emptyTitle")}
        description={t("sales:dashboard.emptyDescription")}
      />
    );
  }

  // A figure someone should act on opens the list it counts.
  const count = (label: string, value: number, status: string) => (
    <Link
      to="/dashboard/workspace/$workspaceId/sales"
      params={{ workspaceId }}
      search={{ tab: "orders", status }}
      aria-label={`${label}: ${value}`}
      className={`inline-flex min-w-8 items-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 ${TEXT_LINK}`}
    >
      {number(value)}
    </Link>
  );
  const openValue = company
    ? company.openValue
    : data.openValue?.find((row) => row.currency === currency);

  return (
    <div className="flex flex-col gap-4">
      <KpiRow className="sm:grid-cols-3 lg:grid-cols-5">
        <KpiTile
          icon={PackageOpen}
          label={t("sales:dashboard.toShip")}
          value={count(t("sales:dashboard.toShip"), counts.toShip, "to_ship")}
        />
        <KpiTile
          icon={CalendarX}
          label={t("sales:dashboard.lateLines")}
          value={count(
            t("sales:dashboard.lateLines"),
            counts.lateLines,
            "late",
          )}
        />
        {counts.toInvoice !== null && (
          <KpiTile
            icon={ReceiptText}
            label={t("sales:dashboard.toInvoice")}
            value={count(
              t("sales:dashboard.toInvoice"),
              counts.toInvoice,
              "to_invoice",
            )}
          />
        )}
        <KpiTile
          icon={Pencil}
          label={t("sales:dashboard.draft")}
          value={count(t("sales:dashboard.draft"), counts.draft, "draft")}
        />
        <KpiTile
          icon={ShieldCheck}
          label={t("sales:dashboard.inApproval")}
          value={count(
            t("sales:dashboard.inApproval"),
            counts.inApproval,
            "in_approval",
          )}
        />
      </KpiRow>

      <LateLines workspaceId={workspaceId} data={data} />

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <OrderList
          workspaceId={workspaceId}
          id="sales-mine-heading"
          title={t("sales:dashboard.myOrders")}
          empty={t("sales:dashboard.noMyOrders")}
          orders={data.myOrders}
        />
        <OrderList
          workspaceId={workspaceId}
          id="sales-recent-heading"
          title={t("sales:dashboard.recentOrders")}
          empty={t("sales:dashboard.noRecentOrders")}
          orders={data.recentOrders}
        />
      </div>

      <section
        aria-labelledby="sales-period-heading"
        className="flex min-w-0 flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sales-period-heading" className="font-semibold text-sm">
            {t("sales:dashboard.sold")}
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {(currencies.length > 1 || foreign) && (
              <OptionSelect
                size="sm"
                className={FILTER_SELECT}
                label={t("sales:dashboard.currency")}
                value={company ? IN_COMPANY : (currency ?? null)}
                onChange={(value) => value && onCurrency(value)}
                options={[
                  ...currencies.map((value) => ({ value, label: value })),
                  ...(foreign
                    ? [
                        {
                          value: IN_COMPANY,
                          label: t("sales:dashboard.allIn", {
                            currency: data.companyCurrency,
                          }),
                        },
                      ]
                    : []),
                ]}
              />
            )}
            <OptionSelect
              size="sm"
              className={FILTER_SELECT}
              label={t("sales:dashboard.period")}
              value={months}
              onChange={(value) => value && onMonths(value)}
              options={MONTHS.map((value) => ({
                value,
                label: t("sales:dashboard.months", { count: Number(value) }),
              }))}
            />
            {!data.pricesHidden && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  saveFile(
                    new Blob(
                      [
                        dashboardCsv(data, [
                          t("sales:dashboard.csv.month"),
                          t("sales:dashboard.csv.currency"),
                          t("sales:dashboard.csv.shipped"),
                          t("sales:dashboard.csv.invoiced"),
                        ]),
                      ],
                      { type: "text/csv;charset=utf-8" },
                    ),
                    `sales-dashboard-${data.today}.csv`,
                  )
                }
              >
                <FileDown aria-hidden />
                {t("sales:dashboard.csv.download")}
              </Button>
            )}
          </div>
        </div>
        <Funnel funnel={funnel} number={number} />
        {data.pricesHidden ? (
          <p className="text-muted-foreground text-sm">
            {t("sales:dashboard.pricesHidden")}
          </p>
        ) : (
          <>
            {openValue && currency && (
              <p className="inline-flex items-center gap-1.5 text-muted-foreground text-sm">
                <Wallet aria-hidden className="size-3.5 shrink-0" />
                {t("sales:dashboard.openValue", {
                  amount: formatAmount(
                    openValue.total,
                    currency,
                    i18n.resolvedLanguage,
                  ),
                })}
              </p>
            )}
            {company && company.noRate.length > 0 && (
              <p className="text-muted-foreground text-sm">
                {t("sales:dashboard.noRate", {
                  currencies: company.noRate.join(", "),
                })}
              </p>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              <MonthChart
                title={t("sales:dashboard.shipped")}
                note={t("sales:dashboard.beforeTax")}
                empty={t("sales:dashboard.nothingShipped")}
                months={data.months}
                rows={company ? company.shippedByMonth : data.shippedByMonth}
                currency={currency}
              />
              {/* Null also when only invoices may not be seen. */}
              {data.invoicedByMonth && (
                <MonthChart
                  title={t("sales:dashboard.invoiced")}
                  note={t("sales:dashboard.beforeTax")}
                  empty={t("sales:dashboard.nothingInvoiced")}
                  months={data.months}
                  rows={
                    company ? company.invoicedByMonth : data.invoicedByMonth
                  }
                  currency={currency}
                />
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/** From a first talk to an order, as counts anyone with the right may see. */
function Funnel({
  funnel,
  number,
}: {
  funnel: SalesDashboard["funnel"];
  number: (value: number) => string;
}) {
  const { t } = useTranslation();
  const steps: [string, number][] = [
    ...(funnel.quotes
      ? ([
          [
            t("sales:dashboard.funnel.opportunities"),
            funnel.quotes.opportunities,
          ],
          [t("sales:dashboard.funnel.waiting"), funnel.quotes.waiting],
          [t("sales:dashboard.funnel.won"), funnel.quotes.won],
          [t("sales:dashboard.funnel.lost"), funnel.quotes.lost],
        ] as [string, number][])
      : []),
    [t("sales:dashboard.funnel.orders"), funnel.orders],
  ];
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3 rounded-md border border-border bg-card px-4 py-3">
      {steps.map(([label, value]) => (
        <div key={label} className="min-w-24">
          <dt className="text-muted-foreground text-xs">{label}</dt>
          <dd className="font-semibold text-lg tabular-nums">
            {number(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function LateLines({
  workspaceId,
  data,
}: {
  workspaceId: string;
  data: SalesDashboard;
}) {
  const { t } = useTranslation();
  const quantity = useFormatQuantity();
  return (
    <section
      aria-labelledby="sales-late-heading"
      className="flex min-w-0 flex-col gap-2"
    >
      <h2 id="sales-late-heading" className="font-semibold text-sm">
        {t("sales:dashboard.lateLines")}
      </h2>
      {data.lateLines.length === 0 ? (
        <p className="rounded-md border border-border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
          {t("sales:dashboard.nothingLate")}
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card">
            {data.lateLines.map((line) => (
              <li key={line.id}>
                <ListRowLink
                  link={salesOrderLink(workspaceId, line.order.id)}
                  number={line.order.number}
                  title={line.description || line.item || ""}
                  meta={
                    <MetaLine
                      parts={[
                        <span
                          key="customer"
                          className="sm:max-w-44 sm:truncate xl:max-w-none"
                          title={line.customer.name}
                        >
                          {line.customer.name}
                        </span>,
                        t("sales:dashboard.toSend", {
                          quantity: quantity(
                            line.toShipQuantity,
                            line.unitCode,
                          ),
                        }),
                        <PromisedDay key="due" date={line.dueDate} late />,
                      ]}
                    />
                  }
                />
              </li>
            ))}
          </ul>
          {data.moreLateLines && (
            <Link
              to="/dashboard/workspace/$workspaceId/sales"
              params={{ workspaceId }}
              search={{ tab: "orders", status: "late", sort: "due" }}
              className={`self-start text-sm ${TEXT_LINK}`}
            >
              {t("sales:dashboard.allLate")}
            </Link>
          )}
        </>
      )}
    </section>
  );
}

/** A short list of orders, each opening its page. */
function OrderList({
  workspaceId,
  id,
  title,
  empty,
  orders,
}: {
  workspaceId: string;
  id: string;
  title: string;
  empty: string;
  orders: SalesDashboard["recentOrders"];
}) {
  const { i18n } = useTranslation();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h2 id={id} className="font-semibold text-sm">
        {title}
      </h2>
      {orders.length === 0 ? (
        <p className="rounded-md border border-border border-dashed px-3 py-2.5 text-muted-foreground text-sm">
          {empty}
        </p>
      ) : (
        <ul className="divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card">
          {orders.map((order) => (
            <li key={order.id}>
              <ListRowLink
                link={salesOrderLink(workspaceId, order.id)}
                number={order.number}
                title={order.customer.name}
                meta={
                  <MetaLine
                    parts={[
                      <SalesOrderStatusBadge
                        key="status"
                        status={
                          order.status as Parameters<
                            typeof SalesOrderStatusBadge
                          >[0]["status"]
                        }
                      />,
                      order.promisedDate ? (
                        <PromisedDay
                          key="due"
                          date={order.promisedDate}
                          late={false}
                        />
                      ) : (
                        formatDateMedium(order.createdAt, i18n.language)
                      ),
                    ]}
                  />
                }
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ChartCard({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-3 p-4">
      <div>
        <h3 className="font-medium text-sm">{title}</h3>
        <p className="text-muted-foreground text-xs">{note}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </Card>
  );
}

function MonthChart({
  title,
  note,
  empty,
  months,
  rows,
  currency,
}: {
  title: string;
  note: string;
  empty: string;
  months: string[];
  rows: SalesDashboard["shippedByMonth"];
  currency: string | undefined;
}) {
  const { i18n } = useTranslation();
  const own = (rows ?? []).filter((row) => row.currency === currency);
  if (!currency || own.length === 0) {
    return (
      <ChartCard title={title} note={note}>
        <p className="text-muted-foreground text-sm">{empty}</p>
      </ChartCard>
    );
  }
  // The axis and the bar ends: "$1.2K". The tooltip header has the total.
  const short = (value: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage, {
      style: "currency",
      currency,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  // Past a year the same month comes twice, so the axis says which one.
  const twice = months.length > 12;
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
  const monthOf = (key: string) => own.find((row) => row.month === key);
  return (
    <ChartCard title={title} note={note}>
      <BarChart
        height={240}
        ariaLabel={title}
        showLegend={false}
        data={months.map((month) => ({
          key: month,
          value: Number(monthOf(month)?.total ?? 0),
        }))}
        series={[{ key: "total", label: title, color: SINGLE_SERIES_COLOR }]}
        valueFormatter={short}
        categoryLabel={(key) => monthName(key)}
        categoryLabelWidth={twice ? 48 : 36}
        tooltipTitle={(key) =>
          [
            monthName(key, true),
            monthOf(key) &&
              formatAmount(
                monthOf(key)?.total ?? "0",
                currency,
                i18n.resolvedLanguage,
              ),
          ]
            .filter(Boolean)
            .join(" · ")
        }
      />
    </ChartCard>
  );
}
