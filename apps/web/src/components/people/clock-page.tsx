import { Link } from "@tanstack/react-router";
import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { Clock as ClockState } from "@/fetchers/people/attendance";
import { useClock } from "@/hooks/queries/people/use-attendance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch } from "@/lib/module-search";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { ClockCard } from "./clock-card";
import { ClockOff } from "./clock-off";
import { clockText, FIGURES, Figure, useHours } from "./hours-ui";
import { StillWorking } from "./still-working";

type ClockPageProps = { workspaceId: string; search: ModuleSearch };

/** Where people clock in and out: at a desk, on a phone, on a shared tablet. */
export function ClockPage({ workspaceId }: ClockPageProps) {
  return (
    <AppGate workspaceId={workspaceId} appKey="people">
      <ClockFrame workspaceId={workspaceId} />
    </AppGate>
  );
}

function ClockFrame({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const { canReadPeople, isCheckingPermissions } = useWorkspacePermission();
  const allowed = canReadPeople();
  const query = useClock(workspaceId, allowed);

  let body: React.ReactNode;
  if (!isCheckingPermissions && !allowed) {
    body = (
      <EmptyState
        icon={<Clock aria-hidden />}
        title={t("people:noAccess.title")}
        description={t("people:noAccess.description")}
      />
    );
  } else if (query.isError && !query.data) {
    body = <LoadError onRetry={() => void query.refetch()} />;
  } else if (!query.data) {
    body = <RecordSkeleton />;
  } else if (!query.data.enabled) {
    body = <ClockOff workspaceId={workspaceId} />;
  } else {
    body = (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-4 pb-10 sm:py-6">
        <ClockCard workspaceId={workspaceId} clock={query.data} />
        {!query.data.open && <StillWorking workspaceId={workspaceId} />}
        <MyHours clock={query.data} />
        {!onDevice && (
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              variant="outline"
              size="sm"
              render={
                <Link
                  to="/dashboard/workspace/$workspaceId/people"
                  params={{ workspaceId }}
                  search={{ tab: "attendance", view: "days" }}
                />
              }
            >
              {t("people:clock.allHours")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              render={
                <Link
                  to="/dashboard/workspace/$workspaceId/people"
                  params={{ workspaceId }}
                  search={{ tab: "weeks" }}
                />
              }
            >
              {t("people:clock.myWeek")}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <WorkspaceLayout
      title={t("people:pages.clock")}
      back={
        // A device has only this page of the module.
        onDevice ? undefined : (
          <TopBarBack
            label={t("people:title")}
            link={
              <Link
                to="/dashboard/workspace/$workspaceId/people"
                params={{ workspaceId }}
              />
            }
          />
        )
      }
    >
      <PageTitle title={t("people:pages.clock")} />
      {body}
    </WorkspaceLayout>
  );
}

/** Today's comings and goings, and the hours of today and of the week. */
export function MyHours({ clock }: { clock: ClockState }) {
  const { t } = useTranslation();
  const hours = useHours();
  // Zero reads as zero in the figures, as on the week, not as a dash.
  const figure = (seconds: number) =>
    seconds === 0
      ? t("tasks:timeTracking.hours", { hours: 0 })
      : hours(seconds);
  const { today, week, timeZone } = clock;
  return (
    <>
      <dl className={FIGURES}>
        <Figure label={t("people:clock.today")} value={figure(today.seconds)} />
        <Figure
          label={t("people:clock.todayPlanned")}
          value={figure(today.plannedSeconds)}
        />
        <Figure label={t("people:clock.week")} value={figure(week.seconds)} />
        <Figure
          label={t("people:hours.overtime")}
          value={figure(week.overtimeSeconds)}
          tone={week.overtimeSeconds >= 60 ? "warning" : undefined}
        />
      </dl>
      <section aria-labelledby="clock-today" className="flex flex-col gap-2">
        <h2 id="clock-today" className="font-semibold text-sm">
          {t("people:clock.todayTitle")}
        </h2>
        {today.entries.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("people:clock.nothingToday")}
          </p>
        ) : (
          <ul className="divide-y divide-border/50 rounded-lg border border-border bg-card">
            {today.entries.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center justify-between gap-3 px-3 py-2 text-sm tabular-nums"
              >
                <span>
                  {clockText(entry.clockIn, timeZone)} –{" "}
                  {entry.clockOut
                    ? clockText(entry.clockOut, timeZone)
                    : t("people:clock.stillIn")}
                </span>
                {entry.clockOut && (
                  <span className="text-muted-foreground">
                    {hours(
                      Math.round(
                        (Date.parse(entry.clockOut) -
                          Date.parse(entry.clockIn)) /
                          1000,
                      ),
                    )}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {today.breakSeconds > 0 && (
          <p className="text-muted-foreground text-xs">
            {t("people:clock.breakOff", { time: hours(today.breakSeconds) })}
          </p>
        )}
      </section>
    </>
  );
}
