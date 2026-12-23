import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useMaintenanceKpis } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDay } from "@/lib/maintenance/datetime";
import { reportPeriodProblem } from "@/lib/maintenance/report-period";
import {
  FILTER_DATE,
  ListToolbar,
  LoadError,
  useFormatMinutes,
} from "./maintenance-common";
import { WorkCenterOptions } from "./maintenance-pickers";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function Tile({
  label,
  value,
  previous,
  tip,
}: {
  label: string;
  value: string;
  previous?: string;
  /** A page tip anchor (data-tip). */
  tip?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-3"
      data-tip={tip}
    >
      <span className="line-clamp-2 text-muted-foreground text-xs">
        {label}
      </span>
      <span className="font-semibold text-2xl tabular-nums">{value}</span>
      {previous !== undefined && (
        <span className="text-muted-foreground text-xs">
          {t("maintenance:kpis.previous", { value: previous })}
        </span>
      )}
    </div>
  );
}

function RankList({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: { id: string; label: string; count: number; shown?: string }[];
  empty: string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.count));
  return (
    <section className="min-w-0 space-y-2 rounded-xl border bg-card p-3">
      <h3 className="font-semibold text-sm">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">{empty}</p>
      ) : (
        <ol className="space-y-1.5">
          {rows.map((row) => (
            <li key={row.id} className="space-y-0.5">
              <div className="flex justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">{row.label}</span>
                <span className="shrink-0 tabular-nums">
                  {row.shown ?? row.count}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-muted" aria-hidden>
                <div
                  className="h-1.5 rounded-full bg-primary"
                  style={{ width: `${(row.count / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Maintenance KPIs: counts and times only, never costs. */
export function KpisTab({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  // Days come as YYYY-MM-DD; anything else (a week or month key) as is.
  const day = (value: string) =>
    DAY.test(value) ? formatDay(value, i18n.language) : value;
  const minutes = useFormatMinutes();
  const sources = {
    machine: t("maintenance:oee.sourceMachine"),
    calendar: t("maintenance:oee.sourceCalendar"),
    mixed: t("maintenance:oee.sourceMixed"),
  };
  const { canReadWorkCenters } = useWorkspacePermission();
  const base = useId();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // What was asked last: a period the API refuses never is, so the figures
  // of the last good one stay on screen while a date is being typed.
  const [asked, setAsked] = useState({ from: "", to: "" });
  const [workCenterId, setWorkCenterId] = useState<string | null>(null);
  const kpis = useMaintenanceKpis(workspaceId, {
    ...(asked.from ? { from: asked.from } : {}),
    ...(asked.to ? { to: asked.to } : {}),
    ...(workCenterId ? { workCenterId } : {}),
  });
  const filtered = Boolean(from || to || workCenterId);
  // A period can have repairs without a failure, and the other way round.
  const periods = [
    ...new Set([
      ...(kpis.data?.failureSeries ?? []).map((item) => item.period),
      ...(kpis.data?.mttrSeries ?? []).map((item) => item.period),
      ...(kpis.data?.mtbfSeries ?? []).map((item) => item.period),
    ]),
  ].sort();
  // Empty inputs mean the API's default period; show it rather than a blank.
  const shownFrom = from || (kpis.data?.current.from ?? "").slice(0, 10);
  const shownTo = to || (kpis.data?.current.to ?? "").slice(0, 10);
  const problem = reportPeriodProblem(shownFrom, shownTo);
  const change = (next: { from: string; to: string }) => {
    setFrom(next.from);
    setTo(next.to);
    const wrong = reportPeriodProblem(
      next.from || shownFrom,
      next.to || shownTo,
    );
    if (!wrong) setAsked(next);
  };

  return (
    <div className="flex min-h-full flex-col">
      <ListToolbar
        trailing={
          filtered ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setFrom("");
                setTo("");
                setAsked({ from: "", to: "" });
                setWorkCenterId(null);
              }}
            >
              {t("maintenance:common.clearFilters")}
            </Button>
          ) : undefined
        }
      >
        <label
          htmlFor={`${base}-from`}
          className="flex items-center gap-1.5 text-muted-foreground text-xs"
        >
          {t("maintenance:kpis.from")}
          <Input
            id={`${base}-from`}
            type="date"
            value={shownFrom}
            max={shownTo || undefined}
            onChange={(event) => change({ from: event.target.value, to })}
            aria-invalid={problem !== null || undefined}
            aria-describedby={problem ? `${base}-problem` : undefined}
            className={FILTER_DATE}
          />
        </label>
        <label
          htmlFor={`${base}-to`}
          className="flex items-center gap-1.5 text-muted-foreground text-xs"
        >
          {t("maintenance:kpis.to")}
          <Input
            id={`${base}-to`}
            type="date"
            value={shownTo}
            min={shownFrom || undefined}
            onChange={(event) => change({ from, to: event.target.value })}
            aria-invalid={problem !== null || undefined}
            aria-describedby={problem ? `${base}-problem` : undefined}
            className={FILTER_DATE}
          />
        </label>
        {canReadWorkCenters() && (
          <WorkCenterOptions
            size="sm"
            label={t("maintenance:orderForm.workCenter")}
            workspaceId={workspaceId}
            value={workCenterId}
            onChange={setWorkCenterId}
            noneLabel={t("maintenance:kpis.allWorkCenters")}
          />
        )}
      </ListToolbar>

      <div className="space-y-4 p-3 sm:p-4">
        {problem && (
          <p
            id={`${base}-problem`}
            role="alert"
            className="text-destructive-foreground text-sm"
          >
            {problem === "long"
              ? t("maintenance:kpis.periodTooLong")
              : t("maintenance:kpis.periodYear")}
          </p>
        )}
        {kpis.isPending ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={t("maintenance:common.loading")}
            className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5"
          >
            {["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map((key) => (
              <Skeleton key={key} className="h-20 rounded-xl" />
            ))}
          </div>
        ) : kpis.isError ? (
          <LoadError onRetry={() => void kpis.refetch()} />
        ) : (
          <>
            <p className="text-muted-foreground text-xs">
              {t("maintenance:kpis.period", {
                from: day(kpis.data.current.from),
                to: day(kpis.data.current.to),
              })}
            </p>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-5">
              <Tile
                label={t("maintenance:kpis.mttr")}
                value={minutes(kpis.data.current.mttrMinutes)}
                previous={minutes(kpis.data.previous.mttrMinutes)}
              />
              <Tile
                label={t("maintenance:kpis.mtbf")}
                value={minutes(kpis.data.current.mtbfMinutes)}
                previous={minutes(kpis.data.previous.mtbfMinutes)}
                tip="maintenance.mtbf"
              />
              <Tile
                label={t("maintenance:kpis.downtime")}
                value={minutes(kpis.data.current.downtimeMinutes)}
                previous={minutes(kpis.data.previous.downtimeMinutes)}
              />
              <Tile
                label={t("maintenance:kpis.failures")}
                value={String(kpis.data.current.failures)}
                previous={String(kpis.data.previous.failures)}
              />
              <Tile
                label={t("maintenance:kpis.repairs")}
                value={String(kpis.data.current.repairs)}
                previous={String(kpis.data.previous.repairs)}
              />
              <Tile
                label={t("maintenance:kpis.downNow")}
                value={String(kpis.data.open.downWorkCenters)}
              />
              <Tile
                label={t("maintenance:kpis.openOrders")}
                value={String(kpis.data.open.total)}
              />
              <Tile
                label={t("maintenance:kpis.preventiveOverdue")}
                value={String(kpis.data.backlog.overdue)}
              />
              <Tile
                label={t("maintenance:kpis.preventiveDueToday")}
                value={String(kpis.data.backlog.dueToday)}
              />
              <Tile
                label={t("maintenance:kpis.preventiveDueSoon")}
                value={String(kpis.data.backlog.dueSoon)}
              />
            </div>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <RankList
                title={t("maintenance:kpis.worstDowntime")}
                empty={t("maintenance:kpis.noDowntime")}
                rows={kpis.data.worstDowntime.map((row) => ({
                  id: row.id,
                  label: row.name,
                  count: row.minutes,
                  shown: minutes(row.minutes),
                }))}
              />
              <RankList
                title={t("maintenance:kpis.worstWorkCenters")}
                empty={t("maintenance:kpis.noFailures")}
                rows={kpis.data.worstWorkCenters.map((row) => ({
                  id: row.id,
                  label: row.name,
                  count: row.failures,
                }))}
              />
              <RankList
                title={t("maintenance:kpis.worstAssets")}
                empty={t("maintenance:kpis.noFailures")}
                rows={kpis.data.worstAssets.map((row) => ({
                  id: row.id,
                  label: `${row.code} · ${row.name}`,
                  count: row.failures,
                }))}
              />
              <RankList
                title={t("maintenance:kpis.failureModes")}
                empty={t("maintenance:kpis.noFailureModes")}
                rows={kpis.data.failureModes.map((row) => ({
                  id: row.id,
                  label: row.name,
                  count: row.count,
                }))}
              />
              {canReadWorkCenters() && (
                <RankList
                  title={t("maintenance:kpis.mtbfByWorkCenter")}
                  empty={t("maintenance:kpis.noMtbf")}
                  rows={kpis.data.mtbfByWorkCenter
                    .filter((row) => row.mtbfMinutes !== null)
                    .map((row) => ({
                      id: row.id,
                      label: `${row.name} · ${sources[row.source]}`,
                      count: row.mtbfMinutes ?? 0,
                      shown: minutes(row.mtbfMinutes),
                    }))}
                />
              )}
            </div>
            <section className="min-w-0 space-y-2 rounded-xl border bg-card p-3">
              <h3 className="font-semibold text-sm">
                {t("maintenance:kpis.trend")}
              </h3>
              {periods.length === 0 ? (
                <p className="text-muted-foreground text-xs">
                  {t("maintenance:kpis.noFailures")}
                </p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-border/60 border-b text-muted-foreground text-xs">
                      <th scope="col" className="py-1.5 text-start font-normal">
                        {t("maintenance:kpis.periodColumn")}
                      </th>
                      <th scope="col" className="py-1.5 text-end font-normal">
                        {t("maintenance:kpis.failures")}
                      </th>
                      <th scope="col" className="py-1.5 text-end font-normal">
                        {t("maintenance:kpis.mttr")}
                      </th>
                      <th scope="col" className="py-1.5 text-end font-normal">
                        {t("maintenance:kpis.mtbf")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {periods.map((period) => (
                      <tr key={period}>
                        <td className="py-1.5">{day(period)}</td>
                        <td className="py-1.5 text-end tabular-nums">
                          {kpis.data.failureSeries.find(
                            (item) => item.period === period,
                          )?.value ?? 0}
                        </td>
                        <td className="py-1.5 text-end tabular-nums">
                          {minutes(
                            kpis.data.mttrSeries.find(
                              (item) => item.period === period,
                            )?.value ?? null,
                          )}
                        </td>
                        <td className="py-1.5 text-end tabular-nums">
                          {minutes(
                            kpis.data.mtbfSeries.find(
                              (item) => item.period === period,
                            )?.value ?? null,
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
            <p className="text-muted-foreground text-xs">
              {t("maintenance:kpis.footnoteHeard")}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
