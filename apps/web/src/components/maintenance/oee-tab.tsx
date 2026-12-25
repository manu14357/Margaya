import { Gauge } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Explain } from "@/components/ai-plant/explanation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { explainOee } from "@/fetchers/ai/plant";
import type { MaintenanceOee } from "@/fetchers/maintenance/maintenance";
import { useMaintenanceOee } from "@/hooks/queries/maintenance/use-maintenance";
import { formatDay } from "@/lib/maintenance/datetime";
import { reportPeriodProblem } from "@/lib/maintenance/report-period";
import {
  EmptyState,
  FILTER_DATE,
  ListToolbar,
  LoadError,
  useFormatMinutes,
} from "./maintenance-common";
import { WorkCenterOptions } from "./maintenance-pickers";

type Row = MaintenanceOee["workCenters"][number];

function usePercent() {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  return (ratio: number | null) =>
    ratio === null ? "—" : format.format(ratio);
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border bg-card p-3">
      <span className="line-clamp-2 text-muted-foreground text-xs">
        {label}
      </span>
      <span className="font-semibold text-2xl tabular-nums">{value}</span>
    </div>
  );
}

/** OEE as a bar; availability stands in while the counts are missing. */
function Bar({ row }: { row: Row }) {
  const value = row.oee ?? row.availability ?? 0;
  return (
    <div className="h-1.5 w-full rounded-full bg-muted" aria-hidden>
      <div
        className={
          row.oee === null
            ? "h-1.5 rounded-full bg-muted-foreground/40"
            : "h-1.5 rounded-full bg-primary"
        }
        style={{ width: `${Math.min(1, value) * 100}%` }}
      />
    </div>
  );
}

/**
 * Overall equipment effectiveness per work center: availability from the
 * machine's signals or the working hours, performance and quality from the
 * pieces reported in Production. Counts and minutes only.
 */
export function OeeTab({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const percent = usePercent();
  const minutes = useFormatMinutes();
  const base = useId();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // What was asked last: a period the API refuses never is, so the figures
  // of the last good one stay on screen while a date is being typed.
  const [asked, setAsked] = useState({ from: "", to: "" });
  const [workCenterId, setWorkCenterId] = useState<string | null>(null);
  const oee = useMaintenanceOee(workspaceId, {
    ...(asked.from ? { from: asked.from } : {}),
    ...(asked.to ? { to: asked.to } : {}),
    ...(workCenterId ? { workCenterId } : {}),
  });
  const filtered = Boolean(from || to || workCenterId);
  // Empty inputs mean the API's default period; show it rather than a blank.
  const shownFrom = from || (oee.data?.from ?? "");
  const shownTo = to || (oee.data?.to ?? "");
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
  const sources: Record<Row["source"], string> = {
    machine: t("maintenance:oee.sourceMachine"),
    calendar: t("maintenance:oee.sourceCalendar"),
    mixed: t("maintenance:oee.sourceMixed"),
  };
  const source = (row: Row) => sources[row.source];
  const performance = (row: Row) =>
    row.performanceCapped
      ? t("maintenance:oee.capped", { value: percent(row.performance) })
      : percent(row.performance);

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
        <div
          className="flex flex-wrap items-center gap-1.5"
          data-tip="maintenance.oee.period"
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
        </div>
        <WorkCenterOptions
          size="sm"
          label={t("maintenance:orderForm.workCenter")}
          workspaceId={workspaceId}
          value={workCenterId}
          onChange={setWorkCenterId}
          noneLabel={t("maintenance:kpis.allWorkCenters")}
        />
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
        {oee.isPending ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={t("maintenance:common.loading")}
            className="space-y-3"
          >
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {["a", "b", "c", "d"].map((key) => (
                <Skeleton key={key} className="h-20 rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-48 rounded-xl" />
          </div>
        ) : oee.isError ? (
          <LoadError onRetry={() => void oee.refetch()} />
        ) : oee.data.workCenters.length === 0 ? (
          <EmptyState
            icon={<Gauge />}
            title={t("maintenance:oee.emptyTitle")}
            description={t("maintenance:oee.emptyDescription")}
          />
        ) : (
          <>
            <p className="text-muted-foreground text-xs">
              {t("maintenance:kpis.period", {
                from: formatDay(oee.data.from, i18n.language),
                to: formatDay(oee.data.to, i18n.language),
              })}
            </p>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <Tile
                label={t("maintenance:oee.oee")}
                value={percent(oee.data.total.oee)}
              />
              <Tile
                label={t("maintenance:oee.availability")}
                value={percent(oee.data.total.availability)}
              />
              <Tile
                label={t("maintenance:oee.performance")}
                value={percent(oee.data.total.performance)}
              />
              <Tile
                label={t("maintenance:oee.quality")}
                value={percent(oee.data.total.quality)}
              />
            </div>
            <Explain
              key={`${oee.data.from}-${oee.data.to}-${workCenterId}`}
              workspaceId={workspaceId}
              app="maintenance"
              label={t("ai:plant.oee.button")}
              empty={t("ai:plant.oee.empty")}
              run={(locale, signal) =>
                explainOee(
                  workspaceId,
                  {
                    from: oee.data.from,
                    to: oee.data.to,
                    ...(workCenterId ? { workCenterId } : {}),
                    locale,
                  },
                  signal,
                )
              }
            />
            {!oee.data.productionOn && (
              <p
                role="note"
                className="rounded-lg border border-dashed px-3 py-2 text-muted-foreground text-xs"
              >
                {t("maintenance:oee.productionOff")}
              </p>
            )}
            <section
              className="min-w-0 rounded-xl border bg-card"
              data-tip="maintenance.oee.table"
              aria-label={t("maintenance:oee.byWorkCenter")}
            >
              <h3 className="px-3 pt-3 pb-2 font-semibold text-sm">
                {t("maintenance:oee.byWorkCenter")}
              </h3>
              {/* Phones: one card per work center. */}
              <ul className="divide-y divide-border/50 md:hidden">
                {oee.data.workCenters.map((row) => (
                  <li key={row.id} className="space-y-1.5 px-3 py-2.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate font-medium text-sm">
                        {row.name}
                      </span>
                      <span className="shrink-0 font-semibold text-sm tabular-nums">
                        {percent(row.oee)}
                      </span>
                    </div>
                    <Bar row={row} />
                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div className="min-w-0">
                        <dt className="text-muted-foreground">
                          {t("maintenance:oee.availability")}
                        </dt>
                        <dd className="tabular-nums">
                          {percent(row.availability)}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-muted-foreground">
                          {t("maintenance:oee.performance")}
                        </dt>
                        <dd className="tabular-nums">{performance(row)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-muted-foreground">
                          {t("maintenance:oee.quality")}
                        </dt>
                        <dd className="tabular-nums">{percent(row.quality)}</dd>
                      </div>
                    </dl>
                    <p className="text-muted-foreground text-xs">
                      {t("maintenance:oee.runningOf", {
                        running: minutes(row.runningMinutes),
                        planned: minutes(row.plannedMinutes),
                      })}{" "}
                      · {source(row)}
                    </p>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-border/60 border-y text-muted-foreground text-xs">
                      <th
                        scope="col"
                        className="px-3 py-1.5 text-start font-normal"
                      >
                        {t("maintenance:orderForm.workCenter")}
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-1.5 text-end font-normal"
                      >
                        {t("maintenance:oee.availability")}
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-1.5 text-end font-normal"
                      >
                        {t("maintenance:oee.performance")}
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-1.5 text-end font-normal"
                      >
                        {t("maintenance:oee.quality")}
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-1.5 text-end font-normal"
                      >
                        {t("maintenance:oee.oee")}
                      </th>
                      <th
                        scope="col"
                        className="w-40 px-3 py-1.5 font-normal"
                        aria-hidden
                      />
                      <th
                        scope="col"
                        className="px-3 py-1.5 text-end font-normal"
                      >
                        {t("maintenance:oee.running")}
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-1.5 text-start font-normal"
                      >
                        {t("maintenance:oee.source")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {oee.data.workCenters.map((row) => (
                      <tr key={row.id}>
                        <td className="max-w-56 truncate px-3 py-2">
                          {row.name}
                        </td>
                        <td className="px-3 py-2 text-end tabular-nums">
                          {percent(row.availability)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-end tabular-nums">
                          {performance(row)}
                        </td>
                        <td className="px-3 py-2 text-end tabular-nums">
                          {percent(row.quality)}
                        </td>
                        <td className="px-3 py-2 text-end font-semibold tabular-nums">
                          {percent(row.oee)}
                        </td>
                        <td className="px-3 py-2">
                          <Bar row={row} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-end text-muted-foreground text-xs tabular-nums">
                          {t("maintenance:oee.runningOf", {
                            running: minutes(row.runningMinutes),
                            planned: minutes(row.plannedMinutes),
                          })}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-muted-foreground text-xs">
                          {source(row)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <p className="text-muted-foreground text-xs">
              {t("maintenance:oee.footnoteHeard")}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
