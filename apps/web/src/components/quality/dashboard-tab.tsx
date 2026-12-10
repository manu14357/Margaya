import { Link } from "@tanstack/react-router";
import {
  BarChart3,
  CalendarX,
  CircleCheck,
  ClipboardList,
  ClipboardX,
  ShieldAlert,
  Timer,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { KpiRow, KpiTile } from "@/components/analytics/kpi-tile";
import BarChart from "@/components/charts/bar-chart";
import LineChart from "@/components/charts/line-chart";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useQualityDashboard } from "@/hooks/queries/quality/use-quality";
import {
  GROUP_CHART_COLORS,
  SINGLE_SERIES_COLOR,
} from "@/lib/charts/series-colors";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import {
  GAUGE_STATUSES,
  type Severity,
  type Source,
  useQualityLabels,
} from "./quality-labels";
import { QualityEmpty, QualityLoadError, shortDate } from "./quality-states";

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

function DashboardBody({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const dashboard = useQualityDashboard(workspaceId);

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

  return (
    <div className="flex flex-col gap-4">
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
          <div className="grid gap-4 lg:grid-cols-2">
            <Breakdown
              title={t("quality:dashboard.bySeverity")}
              rows={data.bySeverity.map((row) => ({
                ...row,
                label: labels.severity[row.key as Severity] ?? row.label,
              }))}
            />
            <Breakdown
              title={t("quality:dashboard.ageing")}
              rows={data.ageing.map((row) => ({
                ...row,
                label: ageLabels[row.key] ?? row.label,
              }))}
            />
            <Breakdown
              title={t("quality:dashboard.byType")}
              rows={data.byType.map((row) =>
                row.key === ""
                  ? {
                      ...row,
                      key: NO_TYPE_KEY,
                      label: t("quality:fields.noType"),
                    }
                  : row,
              )}
            />
            <Breakdown
              title={t("quality:dashboard.bySource")}
              rows={data.bySource.map((row) => ({
                ...row,
                label: labels.source[row.key as Source] ?? row.label,
              }))}
            />
            {data.gauges && (
              <Breakdown
                title={t("quality:dashboard.gauges")}
                rows={GAUGE_STATUSES.map((status) => ({
                  key: status,
                  label: labels.gaugeStatus[status],
                  count: data.gauges?.[status] ?? 0,
                }))}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
