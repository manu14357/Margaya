import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  MachineHistory,
  MachineState,
} from "@/fetchers/maintenance/machines";
import { useMachineHistory } from "@/hooks/queries/maintenance/use-machines";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { formatWhen } from "@/lib/maintenance/datetime";
import { MachineStateBadge, useMachineStateLabels } from "./machine-state";
import {
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
  useFormatMinutes,
} from "./maintenance-common";

type Day = MachineHistory["days"][number];
type Segment = Day["segments"][number];

// Colour and height both tell the states apart: a fault fills the track.
const BAR: Record<MachineState, string> = {
  running: "h-4 bg-(--status-completed)",
  idle: "h-2 bg-(--status-started)",
  down: "h-6 bg-destructive",
  offline: "h-0.5 bg-(--status-backlog)",
};
const STATES: MachineState[] = ["running", "idle", "down", "offline"];
const PERIODS = [7, 14, 31] as const;

const share = (part: number, whole: number) =>
  whole > 0 ? `${(part / whole) * 100}%` : "0%";

/** One day of a machine, midnight to midnight where it stands. */
function DayBar({ day, timeZone }: { day: Day; timeZone: string }) {
  const { t, i18n } = useTranslation();
  const labels = useMachineStateLabels();
  const minutes = useFormatMinutes();
  const start = new Date(day.startsAt).getTime();
  const length = new Date(day.endsAt).getTime() - start;
  const clock = (iso: string) =>
    formatDate(
      iso,
      { hour: "numeric", minute: "2-digit", timeZone },
      i18n.language,
    );
  const heard = STATES.filter((state) => day.minutes[state] > 0);
  const said = heard.length
    ? heard
        .map((state) => `${labels[state]} ${minutes(day.minutes[state])}`)
        .join(", ")
    : t("maintenance:machines.history.noData");
  const name = formatDate(
    day.startsAt,
    { weekday: "short", day: "numeric", month: "short", timeZone },
    i18n.language,
  );
  const place = (segment: Segment) => ({
    left: share(new Date(segment.from).getTime() - start, length),
    width: share(
      new Date(segment.to).getTime() - new Date(segment.from).getTime(),
      length,
    ),
  });
  return (
    <li className="grid grid-cols-[5.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 sm:gap-3">
      <span className="truncate text-muted-foreground text-xs">{name}</span>
      <div
        role="img"
        aria-label={`${name}: ${said}`}
        className="relative h-6 rounded-sm bg-muted/60"
      >
        {day.segments.map((segment) => (
          <span
            key={segment.from}
            title={`${labels[segment.state]} · ${clock(segment.from)} – ${clock(segment.to)}`}
            className="absolute inset-y-0 flex items-center"
            style={place(segment)}
          >
            <span
              className={cn(
                "block w-full min-w-0.5 rounded-[1px]",
                BAR[segment.state],
              )}
            />
          </span>
        ))}
      </div>
      <span className="text-end text-xs tabular-nums">
        {day.minutes.running > 0 ? (
          minutes(day.minutes.running)
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </span>
    </li>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col-reverse gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-lg tabular-nums">{value}</dd>
    </div>
  );
}

/** What a work center's machine does now and did; nothing without one. */
export function MachineSection({
  workspaceId,
  workCenterId,
}: {
  workspaceId: string;
  workCenterId: string;
}) {
  const { t, i18n } = useTranslation();
  const labels = useMachineStateLabels();
  const minutes = useFormatMinutes();
  const [days, setDays] = useState<number>(7);
  const history = useMachineHistory(workspaceId, workCenterId, days);
  const { data } = history;
  // Most work centers have no sensor: no empty section for them.
  if (data && !data.machine) return null;

  let body: React.ReactNode;
  if (history.isPending) {
    body = <Skeleton className="h-40 w-full" />;
  } else if (history.isError || !data) {
    body = <LoadError onRetry={() => void history.refetch()} />;
  } else if (!data.machine?.lastSignalAt) {
    body = (
      <SectionEmpty>{t("maintenance:machines.history.waiting")}</SectionEmpty>
    );
  } else {
    const { summary } = data;
    body = (
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure
            label={t("maintenance:machines.history.running")}
            value={
              summary.runningPercent === null
                ? "—"
                : new Intl.NumberFormat(i18n.language, {
                    style: "percent",
                    maximumFractionDigits: 1,
                  }).format(summary.runningPercent / 100)
            }
          />
          <Figure
            label={t("maintenance:machines.history.downtime")}
            value={minutes(summary.minutes.down)}
          />
          <Figure
            label={t("maintenance:machines.history.stops")}
            value={String(summary.stops)}
          />
          <Figure
            label={t("maintenance:machines.history.longest")}
            value={summary.stops ? minutes(summary.longestStopMinutes) : "—"}
          />
        </dl>
        <div className="space-y-2 rounded-lg border border-border bg-card p-3">
          <ul className="flex flex-wrap gap-x-4 gap-y-1 pb-1">
            {STATES.map((state) => (
              <li key={state} className="flex items-center gap-1.5 text-xs">
                <span
                  aria-hidden
                  className={cn(
                    "w-2.5 shrink-0 rounded-[1px]",
                    BAR[state],
                    state === "down" && "h-4",
                    state === "running" && "h-3",
                  )}
                />
                {labels[state]}
              </li>
            ))}
          </ul>
          <ul
            className="space-y-1.5"
            aria-label={t("maintenance:machines.history.perDay")}
          >
            {data.days.map((day) => (
              <DayBar key={day.date} day={day} timeZone={data.timezone} />
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">
            {t("maintenance:machines.history.legend")}
          </p>
        </div>
        {data.stops.length > 0 && (
          <div className="space-y-2">
            <h3 className="font-medium text-muted-foreground text-xs">
              {t("maintenance:machines.history.faults")}
            </h3>
            <SectionList>
              {data.stops.slice(0, 10).map((stop) => (
                <li
                  key={stop.startedAt}
                  className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2"
                >
                  <span className="min-w-0 flex-1 break-words text-sm">
                    {stop.note ?? t("maintenance:machines.history.noNote")}
                  </span>
                  <MetaLine
                    parts={[
                      formatWhen(stop.startedAt, i18n.language),
                      stop.endedAt
                        ? minutes(
                            (new Date(stop.endedAt).getTime() -
                              new Date(stop.startedAt).getTime()) /
                              60_000,
                          )
                        : t("maintenance:machines.history.stillDown"),
                    ]}
                  />
                </li>
              ))}
            </SectionList>
          </div>
        )}
      </div>
    );
  }

  return (
    <RecordSection
      id="wc-machine"
      title={
        <span className="flex flex-wrap items-center gap-2">
          {t("maintenance:machines.section")}
          {data?.machine &&
            (data.machine.active ? (
              <MachineStateBadge state={data.machine.state} />
            ) : (
              <Badge variant="secondary">
                {t("maintenance:machines.turnedOff")}
              </Badge>
            ))}
          {data?.machine?.active && data.machine.since && (
            <span className="font-normal text-muted-foreground text-xs">
              {t("maintenance:machines.since", {
                time: formatWhen(data.machine.since, i18n.language),
              })}
            </span>
          )}
        </span>
      }
      actions={
        <OptionSelect
          size="sm"
          label={t("maintenance:machines.history.period")}
          value={String(days)}
          onChange={(value) => setDays(Number(value ?? PERIODS[0]))}
          options={PERIODS.map((count) => ({
            value: String(count),
            label: t("maintenance:machines.history.days", { count }),
          }))}
        />
      }
    >
      {body}
    </RecordSection>
  );
}
