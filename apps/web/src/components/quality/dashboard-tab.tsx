import { Link } from "@tanstack/react-router";
import {
  BarChart3,
  CalendarX,
  CircleCheck,
  ClipboardList,
  ClipboardX,
  FileDown,
  ShieldAlert,
  Timer,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { KpiRow, KpiTile } from "@/components/analytics/kpi-tile";
import BarChart from "@/components/charts/bar-chart";
import LineChart from "@/components/charts/line-chart";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import type { QualityDashboardQuery } from "@/fetchers/quality/quality";
import {
  useIssues,
  useQualityDashboard,
} from "@/hooks/queries/quality/use-quality";
import { downloadCsv } from "@/lib/analytics/export";
import {
  GROUP_CHART_COLORS,
  SINGLE_SERIES_COLOR,
} from "@/lib/charts/series-colors";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { dashboardCsv } from "./dashboard-csv";
import {
  GAUGE_STATUSES,
  type Severity,
  type Source,
  useQualityLabels,
} from "./quality-labels";
import { QualityEmpty, QualityLoadError, shortDate } from "./quality-states";
import { IssueStatusChip, SeverityMark } from "./quality-ui";

type Row = { key: string; label: string; count: number };

// NCRs without a type come back under an empty key.
const NO_TYPE_KEY = "__none__";

/** A dashboard card: the analytics card frame with a title. */
function ChartCard({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Card className={cn("min-w-0 gap-3 p-4", className)}>
      <h2 className="font-medium text-sm">{title}</h2>
      <div className="min-w-0">{children}</div>
    </Card>
  );
}

/** Counts per category as horizontal bars; each bar carries its number. */
function Breakdown({ title, rows }: { title: string; rows: Row[] }) {
  const { t } = useTranslation();
  const labelOf = (key: string) =>
    rows.find((row) => row.key === key)?.label ?? key;
  return (
    <ChartCard title={title}>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-muted-foreground text-sm">
          {t("quality:dashboard.none")}
        </p>
      ) : (
        <BarChart
          orientation="horizontal"
          ariaLabel={title}
          showLegend={false}
          data={rows.map((row) => ({ key: row.key, value: row.count }))}
          series={[
            {
              key: "count",
              label: t("quality:dashboard.count"),
              color: SINGLE_SERIES_COLOR,
            },
          ]}
          categoryLabel={(key) => (
            <span className="truncate">{labelOf(key)}</span>
          )}
          tooltipTitle={labelOf}
        />
      )}
    </ChartCard>
  );
}

function DashboardSkeleton() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("quality:states.loading")}
      className="flex flex-col gap-4"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {["a", "b", "c", "d"].map((key) => (
          <Skeleton key={key} className="h-[84px] rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-2xl" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-44 rounded-2xl" />
        <Skeleton className="h-44 rounded-2xl" />
      </div>
    </div>
  );
}

/** The Quality dashboard over the NCRs the caller can see. */
export function DashboardTab({ workspaceId }: { workspaceId: string }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-4 md:px-6 md:py-5">
      <DashboardBody workspaceId={workspaceId} />
    </div>
  );
}

/** A short list of NCRs: recently opened, or assigned to the caller. */
function IssueShortList({
  workspaceId,
  title,
  query,
  empty,
}: {
  workspaceId: string;
  title: string;
  query: Record<string, string>;
  empty: string;
}) {
  const issues = useIssues(workspaceId, { limit: "5", ...query } as Parameters<
    typeof useIssues
  >[1]);
  const rows = issues.data?.issues ?? [];
  return (
    <ChartCard title={title}>
      {issues.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : issues.isError ? (
        <QualityLoadError onRetry={() => void issues.refetch()} />
      ) : rows.length === 0 ? (
        <p className="py-4 text-center text-muted-foreground text-sm">
          {empty}
        </p>
      ) : (
        <ul className="-mx-1 flex flex-col">
          {rows.map((issue) => (
            <li
              key={issue.id}
              className="flex min-h-9 flex-wrap items-center gap-x-2 gap-y-0.5 px-1 py-1"
            >
              <Link
                to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
                params={{ workspaceId, issueId: issue.id }}
                className="rounded-sm font-mono text-xs hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {issue.number}
              </Link>
              <span className="min-w-0 flex-1 truncate text-[13px]">
                {issue.task.title}
              </span>
              <SeverityMark severity={issue.severity} />
              <IssueStatusChip closed={Boolean(issue.closedAt)} />
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

function DashboardBody({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const ids = { from: useId(), to: useId() };
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const query: QualityDashboardQuery = {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
  const dashboard = useQualityDashboard(workspaceId, query);
  const periodBar = (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-1">
        <label htmlFor={ids.from} className="text-muted-foreground text-xs">
          {t("quality:dashboard.from")}
        </label>
        <Input
          id={ids.from}
          type="date"
          value={from}
          max={to || undefined}
          onChange={(event) => setFrom(event.target.value)}
          className="h-8 w-40"
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={ids.to} className="text-muted-foreground text-xs">
          {t("quality:dashboard.to")}
        </label>
        <Input
          id={ids.to}
          type="date"
          value={to}
          min={from || undefined}
          onChange={(event) => setTo(event.target.value)}
          className="h-8 w-40"
        />
      </div>
      {(from || to) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setFrom("");
            setTo("");
          }}
        >
          {t("quality:dashboard.allTime")}
        </Button>
      )}
    </div>
  );

  if (dashboard.isPending) return <DashboardSkeleton />;
  if (dashboard.isError || !dashboard.data) {
    return <QualityLoadError onRetry={() => void dashboard.refetch()} />;
  }
  const data = dashboard.data;
  const number = (value: number) =>
    formatNumber(value, { maximumFractionDigits: 1 }, i18n.language);
  const nothingYet =
    data.open === 0 &&
    data.closedLast30Days === 0 &&
    data.weekly.every((week) => week.opened === 0 && week.closed === 0);
  const ageLabels: Record<string, string> = {
    "0-7": t("quality:dashboard.age0to7"),
    "8-30": t("quality:dashboard.age8to30"),
    "31-90": t("quality:dashboard.age31to90"),
    "90+": t("quality:dashboard.age90plus"),
  };
  const failRate =
    data.inspections.completed > 0
      ? `${number((data.inspections.failed / data.inspections.completed) * 100)}%`
      : "–";
  // A figure someone should act on opens the list it counts.
  const listLink = (
    search: { tab: "issues" | "actions"; containment?: "uncontained" },
    label: string,
    value: number,
  ) => (
    <Link
      to="/dashboard/workspace/$workspaceId/quality"
      params={{ workspaceId }}
      search={search}
      aria-label={`${label}: ${number(value)}`}
      className="inline-flex min-w-8 items-center rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    >
      {number(value)}
    </Link>
  );
  const opened = t("quality:dashboard.opened");
  const closed = t("quality:dashboard.closed");
  const severityRows = data.bySeverity.map((row) => ({
    ...row,
    label: labels.severity[row.key as Severity] ?? row.label,
  }));
  const ageRows = data.ageing.map((row) => ({
    ...row,
    label: ageLabels[row.key] ?? row.label,
  }));
  const typeRows = data.byType.map((row) =>
    row.key === ""
      ? { ...row, key: NO_TYPE_KEY, label: t("quality:fields.noType") }
      : row,
  );
  const sourceRows = data.bySource.map((row) => ({
    ...row,
    label: labels.source[row.key as Source] ?? row.label,
  }));
  const gaugeRows = data.gauges
    ? GAUGE_STATUSES.map((status) => ({
        key: status,
        label: labels.gaugeStatus[status],
        count: data.gauges?.[status] ?? 0,
      }))
    : null;
  const titles = data.period
    ? {
        severity: t("quality:dashboard.periodBySeverity"),
        type: t("quality:dashboard.periodByType"),
        source: t("quality:dashboard.periodBySource"),
        supplier: t("quality:dashboard.periodBySupplier"),
      }
    : {
        severity: t("quality:dashboard.bySeverity"),
        type: t("quality:dashboard.byType"),
        source: t("quality:dashboard.bySource"),
        supplier: t("quality:dashboard.bySupplier"),
      };
  const download = () => {
    const figures = [
      { label: t("quality:dashboard.open"), count: data.open },
      { label: t("quality:dashboard.uncontained"), count: data.uncontained },
      {
        label: t("quality:dashboard.overdueActions"),
        count: data.overdueActions,
      },
      { label: t("quality:dashboard.closed30"), count: data.closedLast30Days },
      ...(data.period
        ? [
            {
              label: t("quality:dashboard.periodOpened"),
              count: data.period.opened,
            },
            {
              label: t("quality:dashboard.periodClosed"),
              count: data.period.closed,
            },
          ]
        : []),
    ];
    const text = dashboardCsv(
      {
        section: t("quality:dashboard.csv.section"),
        label: t("quality:dashboard.csv.label"),
        count: t("quality:dashboard.count"),
      },
      [
        { title: t("quality:dashboard.csv.figures"), rows: figures },
        {
          title: t("quality:dashboard.weekly"),
          rows: data.weekly.flatMap((week) => [
            { label: `${week.weekStart} ${opened}`, count: week.opened },
            { label: `${week.weekStart} ${closed}`, count: week.closed },
          ]),
        },
        { title: titles.severity, rows: severityRows },
        { title: t("quality:dashboard.ageing"), rows: ageRows },
        { title: titles.type, rows: typeRows },
        { title: titles.source, rows: sourceRows },
        ...(data.bySupplier
          ? [
              {
                title: titles.supplier,
                rows: data.bySupplier,
              },
            ]
          : []),
        ...(gaugeRows
          ? [{ title: t("quality:dashboard.gauges"), rows: gaugeRows }]
          : []),
      ],
    );
    const today = new Date().toISOString().slice(0, 10);
    downloadCsv(`quality-dashboard-${from || "all"}-${to || today}.csv`, text);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        {periodBar}
        <Button
          variant="outline"
          size="sm"
          className="gap-1"
          onClick={download}
        >
          <FileDown aria-hidden className="size-3.5" />
          {t("quality:dashboard.csv.download")}
        </Button>
      </div>
      <KpiRow>
        <KpiTile
          icon={ClipboardList}
          label={t("quality:dashboard.open")}
          value={listLink(
            { tab: "issues" },
            t("quality:dashboard.open"),
            data.open,
          )}
        />
        <KpiTile
          icon={ShieldAlert}
          label={t("quality:dashboard.uncontained")}
          value={listLink(
            { tab: "issues", containment: "uncontained" },
            t("quality:dashboard.uncontained"),
            data.uncontained,
          )}
        />
        <KpiTile
          icon={CalendarX}
          label={t("quality:dashboard.overdueActions")}
          value={listLink(
            { tab: "actions" },
            t("quality:dashboard.overdueActions"),
            data.overdueActions,
          )}
        />
        <KpiTile
          icon={CircleCheck}
          label={t("quality:dashboard.closed30")}
          value={number(data.closedLast30Days)}
        />
        <KpiTile
          icon={Timer}
          label={t("quality:dashboard.daysToClose")}
          value={
            data.averageDaysToClose === null
              ? "–"
              : number(data.averageDaysToClose)
          }
        />
        <KpiTile
          icon={ClipboardX}
          label={t("quality:dashboard.inspectionFailRate")}
          value={failRate}
          detail={
            data.inspections.completed > 0
              ? t("quality:dashboard.inspectionsDetail", {
                  failed: number(data.inspections.failed),
                  completed: number(data.inspections.completed),
                })
              : undefined
          }
        />
      </KpiRow>
      {nothingYet ? (
        <QualityEmpty
          icon={<BarChart3 aria-hidden />}
          title={t("quality:dashboard.emptyTitle")}
          description={t("quality:dashboard.emptyDescription")}
        />
      ) : (
        <>
          <ChartCard title={t("quality:dashboard.weekly")}>
            <LineChart
              height={220}
              labels={data.weekly.map((week) =>
                shortDate(week.weekStart, i18n.language),
              )}
              tooltipTitle={(index) =>
                t("quality:dashboard.weekOf", {
                  date: shortDate(data.weekly[index]?.weekStart, i18n.language),
                })
              }
              series={[
                {
                  key: "opened",
                  label: opened,
                  // The same colours as the open and closed status chips.
                  color: GROUP_CHART_COLORS.started,
                  values: data.weekly.map((week) => week.opened),
                },
                {
                  key: "closed",
                  label: closed,
                  color: GROUP_CHART_COLORS.completed,
                  values: data.weekly.map((week) => week.closed),
                },
              ]}
              ariaLabel={t("quality:dashboard.weekly")}
            />
          </ChartCard>
          <p className="text-muted-foreground text-sm" role="status">
            {data.period
              ? t("quality:dashboard.periodSummary", {
                  opened: number(data.period.opened),
                  closed: number(data.period.closed),
                })
              : t("quality:dashboard.openNowHint")}
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Breakdown title={titles.severity} rows={severityRows} />
            <Breakdown title={t("quality:dashboard.ageing")} rows={ageRows} />
            <Breakdown title={titles.type} rows={typeRows} />
            <Breakdown title={titles.source} rows={sourceRows} />
            {data.bySupplier && (
              <Breakdown title={titles.supplier} rows={data.bySupplier} />
            )}
            {gaugeRows && (
              <Breakdown
                title={t("quality:dashboard.gauges")}
                rows={gaugeRows}
              />
            )}
          </div>
        </>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <IssueShortList
          workspaceId={workspaceId}
          title={t("quality:dashboard.recent")}
          query={{}}
          empty={t("quality:dashboard.recentEmpty")}
        />
        <IssueShortList
          workspaceId={workspaceId}
          title={t("quality:dashboard.mine")}
          query={{ mine: "true", status: "open" }}
          empty={t("quality:dashboard.mineEmpty")}
        />
      </div>
    </div>
  );
}
