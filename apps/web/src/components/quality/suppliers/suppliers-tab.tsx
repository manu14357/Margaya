import { useNavigate } from "@tanstack/react-router";
import { CalendarX, ChevronDown, Truck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { Button } from "@/components/ui/button";
import type {
  ScarSummary,
  ScorecardPeriod,
  ScorecardRow,
} from "@/fetchers/quality/supplier-quality";
import {
  useScars,
  useSupplierScorecard,
  useSupplierTrend,
} from "@/hooks/queries/quality/use-supplier-quality";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import {
  FILTER_SELECT,
  FilterSelect,
  ListRow,
  ListToolbar,
} from "../quality-list";
import {
  localDay,
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality-states";
import { MetaLine } from "../quality-ui";
import { PeriodSteps, periodLabel } from "./period-steps";
import { ScarStatusChip } from "./scar-ui";

type View = "scars" | "scorecard";
type StatusFilter = "open" | "waiting" | "closed" | "all";

/**
 * Supplier quality: the corrective action requests sent to suppliers, and
 * how each supplier did per month or quarter. "Show" switches between them.
 */
export function SuppliersTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { canReadSuppliers, isCheckingPermissions } = useWorkspacePermission();
  const [view, setView] = useState<View>("scars");
  const [status, setStatus] = useState<StatusFilter>("open");
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [period, setPeriod] = useState<ScorecardPeriod>("month");
  const [date, setDate] = useState<string>();

  if (apps.isPending || isCheckingPermissions) return <QualityRowsSkeleton />;
  if (!apps.isEnabled("purchasing")) {
    return (
      <QualityEmpty
        icon={<Truck aria-hidden />}
        title={t("quality:suppliers.purchasingOffTitle")}
        description={t("quality:suppliers.purchasingOffDescription")}
      />
    );
  }
  if (!canReadSuppliers()) {
    return (
      <QualityEmpty
        icon={<Truck aria-hidden />}
        title={t("quality:noAccess.title")}
        description={t("quality:suppliers.noAccess")}
      />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <FilterSelect<View>
          label={t("quality:risks.show")}
          value={view}
          onChange={setView}
          options={[
            { value: "scars", label: t("quality:suppliers.requests") },
            { value: "scorecard", label: t("quality:scorecard.title") },
          ]}
        />
        {view === "scars" ? (
          <>
            <FilterSelect<StatusFilter>
              label={t("quality:scar.fields.status")}
              value={status}
              onChange={setStatus}
              options={[
                { value: "open", label: t("quality:suppliers.filter.open") },
                {
                  value: "waiting",
                  label: t("quality:suppliers.filter.waiting"),
                },
                { value: "closed", label: t("quality:scar.status.closed") },
                { value: "all", label: t("quality:suppliers.filter.all") },
              ]}
            />
            <SupplierPicker
              workspaceId={workspaceId}
              size="sm"
              className={FILTER_SELECT}
              label={t("quality:scar.fields.supplier")}
              value={supplierId}
              noneLabel={t("quality:suppliers.filter.everySupplier")}
              onChange={(id) => setSupplierId(id)}
            />
          </>
        ) : (
          <FilterSelect<ScorecardPeriod>
            label={t("quality:scorecard.period")}
            value={period}
            onChange={(next) => {
              setPeriod(next);
              setDate(undefined);
            }}
            options={[
              { value: "month", label: t("quality:scorecard.perMonth") },
              { value: "quarter", label: t("quality:scorecard.perQuarter") },
            ]}
          />
        )}
      </ListToolbar>
      {view === "scars" ? (
        <ScarList
          workspaceId={workspaceId}
          status={status}
          supplierId={supplierId}
        />
      ) : (
        <Scorecard
          workspaceId={workspaceId}
          period={period}
          date={date}
          onDate={setDate}
        />
      )}
    </div>
  );
}

/** True while the supplier owes an answer and its day has passed. */
export function isAnswerLate(
  scar: Pick<ScarSummary, "status" | "dueDate">,
  today = localDay(),
): boolean {
  return (
    (scar.status === "sent" || scar.status === "rejected") &&
    scar.dueDate !== null &&
    scar.dueDate < today
  );
}

function ScarList({
  workspaceId,
  status,
  supplierId,
}: {
  workspaceId: string;
  status: StatusFilter;
  supplierId: string | null;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const scars = useScars(workspaceId, {
    ...(status === "all" ? {} : { status }),
    ...(supplierId ? { supplierId } : {}),
  });
  const rows = scars.data?.pages.flatMap((page) => page.scars) ?? [];
  if (scars.isPending) return <QualityRowsSkeleton />;
  if (scars.isError) {
    return <QualityLoadError onRetry={() => void scars.refetch()} />;
  }
  if (rows.length === 0) {
    return (
      <QualityEmpty
        icon={<Truck aria-hidden />}
        title={
          status === "open" && !supplierId
            ? t("quality:suppliers.emptyTitle")
            : t("quality:suppliers.emptyFilteredTitle")
        }
        description={t("quality:suppliers.emptyDescription")}
      />
    );
  }
  return (
    <>
      <ul aria-label={t("quality:suppliers.requests")}>
        {rows.map((scar) => (
          <li key={scar.id}>
            <ListRow
              number={scar.number}
              title={scar.issue.title}
              muted={scar.status === "closed"}
              onClick={() =>
                void navigate({
                  to: "/dashboard/workspace/$workspaceId/quality/scars/$scarId",
                  params: { workspaceId, scarId: scar.id },
                })
              }
              meta={
                <>
                  <ScarStatusChip status={scar.status} />
                  <MetaLine
                    parts={[
                      scar.supplier.name,
                      scar.issue.number,
                      scar.dueDate &&
                        (isAnswerLate(scar) ? (
                          <span className="inline-flex items-center gap-1 font-medium text-destructive-foreground">
                            <CalendarX aria-hidden className="size-3" />
                            {t("quality:suppliers.late", {
                              date: shortDate(
                                `${scar.dueDate}T00:00:00`,
                                i18n.language,
                              ),
                            })}
                          </span>
                        ) : (
                          t("quality:suppliers.due", {
                            date: shortDate(
                              `${scar.dueDate}T00:00:00`,
                              i18n.language,
                            ),
                          })
                        )),
                    ]}
                  />
                </>
              }
            />
          </li>
        ))}
      </ul>
      {scars.hasNextPage && (
        <div className="p-3">
          <Button
            variant="outline"
            size="sm"
            loading={scars.isFetchingNextPage}
            onClick={() => void scars.fetchNextPage()}
          >
            {t("quality:suppliers.more")}
          </Button>
        </div>
      )}
    </>
  );
}

const percent = (rate: number | null) =>
  rate === null
    ? "–"
    : formatNumber(rate, { style: "percent", maximumFractionDigits: 1 });

function Scorecard({
  workspaceId,
  period,
  date,
  onDate,
}: {
  workspaceId: string;
  period: ScorecardPeriod;
  date?: string;
  onDate: (date: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const card = useSupplierScorecard(workspaceId, {
    period,
    ...(date ? { date } : {}),
  });
  if (card.isPending) return <QualityRowsSkeleton />;
  if (card.isError) {
    const denied = card.error instanceof HttpError && card.error.status === 403;
    return denied ? (
      <QualityEmpty
        icon={<Truck aria-hidden />}
        title={t("quality:noAccess.title")}
        description={t("quality:suppliers.noAccess")}
      />
    ) : (
      <QualityLoadError onRetry={() => void card.refetch()} />
    );
  }
  const { rows, start, end } = card.data;
  return (
    <div className="flex flex-col gap-3 px-3 py-3 sm:px-4">
      <PeriodSteps period={period} start={start} end={end} onDate={onDate} />
      <p className="max-w-3xl text-muted-foreground text-xs">
        {t("quality:scorecard.how")}
      </p>
      {rows.length === 0 ? (
        <QualityEmpty
          icon={<Truck aria-hidden />}
          title={t("quality:scorecard.emptyTitle")}
          description={t("quality:scorecard.emptyDescription")}
        />
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border bg-card">
          {rows.map((row) => (
            <SupplierRow
              key={row.supplier.id}
              workspaceId={workspaceId}
              period={period}
              row={row}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One supplier: the score, the three rates, and its last six periods. */
function SupplierRow({
  workspaceId,
  period,
  row,
}: {
  workspaceId: string;
  period: ScorecardPeriod;
  row: ScorecardRow;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const facts: [string, string, string | null][] = [
    [
      t("quality:scorecard.rejected"),
      percent(row.rejectRate),
      row.inspectedQuantity > 0
        ? t("quality:scorecard.ofInspected", {
            rejected: formatNumber(row.rejectedQuantity),
            inspected: formatNumber(row.inspectedQuantity),
          })
        : null,
    ],
    [
      t("quality:scorecard.onTime"),
      percent(row.onTimeRate),
      row.dueLines > 0
        ? t("quality:scorecard.ofLines", {
            onTime: row.onTimeLines,
            total: row.dueLines,
          })
        : null,
    ],
    [
      t("quality:scorecard.answered"),
      percent(row.responseRate),
      row.scarsSent > 0
        ? t("quality:scorecard.ofRequests", {
            onTime: row.scarsAnsweredOnTime,
            total: row.scarsSent,
          })
        : null,
    ],
  ];
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full flex-col gap-2 px-3 py-2.5 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:flex-row md:items-center md:gap-4"
      >
        <span className="flex min-w-0 items-center gap-2 md:flex-1">
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform",
              !open && "-rotate-90 rtl:rotate-90",
            )}
          />
          <span className="min-w-0 flex-1 truncate font-medium text-sm">
            {row.supplier.name}
          </span>
          <span className="shrink-0 font-semibold text-sm tabular-nums md:hidden">
            {row.score === null ? "–" : Math.round(row.score)}
          </span>
        </span>
        <span className="grid grid-cols-3 gap-x-3 ps-5.5 md:w-96 lg:w-120 md:ps-0">
          {facts.map(([label, value, detail]) => (
            <span key={label} className="min-w-0">
              <span className="block text-muted-foreground text-xs">
                {label}
              </span>
              <span className="block text-sm tabular-nums">{value}</span>
              {detail && (
                <span className="block text-muted-foreground text-xs tabular-nums">
                  {detail}
                </span>
              )}
            </span>
          ))}
        </span>
        <span className="hidden w-16 shrink-0 text-end md:block">
          <span className="block text-muted-foreground text-xs">
            {t("quality:scorecard.score")}
          </span>
          <span className="block font-semibold text-sm tabular-nums">
            {row.score === null ? "–" : Math.round(row.score)}
          </span>
        </span>
      </button>
      {open && (
        <SupplierTrendTable
          workspaceId={workspaceId}
          supplierId={row.supplier.id}
          period={period}
        />
      )}
    </li>
  );
}

function SupplierTrendTable({
  workspaceId,
  supplierId,
  period,
}: {
  workspaceId: string;
  supplierId: string;
  period: ScorecardPeriod;
}) {
  const { t, i18n } = useTranslation();
  const trend = useSupplierTrend(workspaceId, supplierId, period);
  if (trend.isPending) return <QualityRowsSkeleton rows={2} />;
  if (trend.isError) {
    return <QualityLoadError onRetry={() => void trend.refetch()} />;
  }
  return (
    <div className="overflow-x-auto border-border border-t px-3 py-2">
      <table className="w-full min-w-120 text-sm tabular-nums">
        <caption className="sr-only">{t("quality:scorecard.trend")}</caption>
        <thead>
          <tr className="text-start text-muted-foreground text-xs [&>th]:py-1 [&>th]:pe-3 [&>th]:text-start [&>th]:font-normal">
            <th scope="col">{t("quality:scorecard.period")}</th>
            <th scope="col">{t("quality:scorecard.rejected")}</th>
            <th scope="col">{t("quality:scorecard.onTime")}</th>
            <th scope="col">{t("quality:scorecard.answered")}</th>
            <th scope="col">{t("quality:scorecard.ncrs")}</th>
            <th scope="col">{t("quality:scorecard.score")}</th>
          </tr>
        </thead>
        <tbody>
          {trend.data.periods.map(({ start, row }) => (
            <tr key={start} className="[&>*]:py-1 [&>*]:pe-3">
              <th scope="row" className="text-start font-normal">
                {periodLabel(start, period, i18n.language)}
              </th>
              <td>{percent(row?.rejectRate ?? null)}</td>
              <td>{percent(row?.onTimeRate ?? null)}</td>
              <td>{percent(row?.responseRate ?? null)}</td>
              <td>{row?.ncrs ?? 0}</td>
              <td className="font-medium">
                {row?.score == null ? "–" : Math.round(row.score)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
