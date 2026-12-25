import { Link, useNavigate } from "@tanstack/react-router";
import {
  CalendarClock,
  CircleAlert,
  Factory,
  HardHat,
  LogOut,
  MapPin,
  Wrench,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import { PickRow } from "@/components/inventory/scan-choices";
import { ScanField } from "@/components/inventory/scan-field";
import {
  FloorEmpty,
  type Notice,
  NoticeBar,
} from "@/components/inventory/scan-floor";
import { MachineStateBadge } from "@/components/maintenance/machine-state";
import {
  EmptyState,
  LoadError,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { ClockLink } from "@/components/people/clock-link";
import { clockText } from "@/components/people/hours-ui";
import { FloorSchedule } from "@/components/scheduling/floor-schedule";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AppGate } from "@/components/workspace-apps/app-gate";
import {
  type FloorMatch,
  type FloorWorkCenter,
  scanFloorLabel,
} from "@/fetchers/production/floor";
import { useClockMutation } from "@/hooks/mutations/people/use-attendance-mutations";
import { useEndShift } from "@/hooks/mutations/production/use-floor-mutations";
import { useClock } from "@/hooks/queries/people/use-attendance";
import {
  useFloorQueue,
  useFloorWorkCenters,
  useMyWork,
} from "@/hooks/queries/production/use-floor";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import {
  isOpen,
  readFloorView,
  readStation,
  rememberFloorView,
  rememberStation,
} from "@/lib/production-floor";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { formatLoggedTime } from "@/lib/time-entry/format";
import { BIG_BUTTON, FloorCards } from "./floor-ui";
import { MachineDownPanel } from "./machine-down-panel";

const VIEWS = ["mine", "station", "schedule"] as const;
type View = (typeof VIEWS)[number];

type FloorPageProps = { workspaceId: string; search: ModuleSearch };

/**
 * Where people at the machines start: their own work, the queue of the work
 * center this device stands at, and a scan of a traveler label.
 */
export function FloorPage(props: FloorPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="production">
      <FloorFrame {...props} />
    </AppGate>
  );
}

function FloorFrame({ workspaceId, search }: FloorPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const onDevice = useSharedDeviceMode();
  const { canReadSchedule, canReadWorkOrders, isCheckingPermissions } =
    useWorkspacePermission();
  const scheduled =
    useWorkspaceApps(workspaceId).isEnabled("scheduling") && canReadSchedule();
  const views = VIEWS.filter((known) => known !== "schedule" || scheduled);
  const [station, setStation] = useState(() => readStation(workspaceId));
  // A person who chose no station gets the one the staffing plan gives them
  // today, until they choose another. A device keeps its own.
  const [planDismissed, setPlanDismissed] = useState(false);
  const planned = useMyWork(workspaceId, !onDevice && !station).data
    ?.stationToday;
  const stationId =
    station ?? (onDevice || planDismissed ? null : (planned?.id ?? null));
  // A device that knows its station opens there; a person opens at theirs, or
  // where they were when they come back from an operation.
  const view =
    views.find((known) => known === search.view) ??
    (onDevice
      ? undefined
      : views.find((known) => known === readFloorView(workspaceId))) ??
    (onDevice && station ? "station" : "mine");
  useEffect(() => rememberFloorView(workspaceId, view), [workspaceId, view]);
  const open = (next: View) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/production/floor",
      params: { workspaceId },
      search: { view: next },
      replace: true,
    });
  const chooseStation = (id: string | null) => {
    rememberStation(workspaceId, id);
    setStation(id);
    if (id === null) setPlanDismissed(true);
  };
  const labels: Record<View, string> = {
    mine: t("production:floor.views.mine"),
    station: t("production:floor.views.station"),
    schedule: t("scheduling:floor.view"),
  };
  const icons = { mine: HardHat, station: Factory, schedule: CalendarClock };

  return (
    <WorkspaceLayout
      title={t("production:pages.floor")}
      back={
        // A device has only the floor of this module.
        onDevice ? undefined : (
          <TopBarBack
            label={t("production:title")}
            link={
              <Link
                to="/dashboard/workspace/$workspaceId/production"
                params={{ workspaceId }}
              />
            }
          />
        )
      }
    >
      <PageTitle title={t("production:pages.floor")} />
      {isCheckingPermissions ? (
        <RecordSkeleton />
      ) : !canReadWorkOrders() ? (
        <EmptyState
          icon={<Factory aria-hidden />}
          title={t("production:noAccess.title")}
          description={t("production:noAccess.description")}
        />
      ) : (
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-4 pb-10">
          <nav
            aria-label={t("production:floor.views.label")}
            className="grid auto-cols-fr grid-flow-col gap-2"
          >
            {views.map((option) => {
              const Icon = icons[option];
              const current = option === view;
              return (
                <Button
                  key={option}
                  variant={current ? "default" : "outline"}
                  aria-current={current ? "page" : undefined}
                  className={cn(BIG_BUTTON, scheduled && "max-sm:px-2")}
                  onClick={() => open(option)}
                >
                  <Icon
                    aria-hidden
                    className={cn("size-5", scheduled && "max-sm:hidden")}
                  />
                  <span className="truncate">{labels[option]}</span>
                </Button>
              );
            })}
          </nav>
          <ClockLink workspaceId={workspaceId} />
          <FloorScan workspaceId={workspaceId} />
          {view === "mine" ? (
            <MyWork
              workspaceId={workspaceId}
              onStation={() => open("station")}
            />
          ) : view === "schedule" ? (
            <FloorSchedule workspaceId={workspaceId} />
          ) : (
            <Station
              workspaceId={workspaceId}
              stationId={stationId}
              fromPlan={!station && stationId !== null}
              onChoose={chooseStation}
            />
          )}
        </div>
      )}
    </WorkspaceLayout>
  );
}

/** Opens what a traveler label names. Nothing is written by a scan. */
export function FloorScan({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [looking, setLooking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [matches, setMatches] = useState<FloorMatch[]>([]);
  // Only the newest scan counts: a slow answer never overtakes it.
  const latest = useRef(0);

  const go = (match: FloorMatch) => {
    setMatches([]);
    void (match.type === "unit"
      ? navigate({
          to: "/dashboard/workspace/$workspaceId/production/floor/units/$lotId",
          params: { workspaceId, lotId: match.id },
        })
      : navigate({
          to: "/dashboard/workspace/$workspaceId/production/floor/operations/$operationId",
          params: { workspaceId, operationId: match.id },
        }));
  };
  const onCode = async (code: string) => {
    latest.current += 1;
    const turn = latest.current;
    setLooking(true);
    setNotice(null);
    setMatches([]);
    try {
      const found = await scanFloorLabel(workspaceId, code);
      if (turn !== latest.current) return;
      const [first] = found.matches;
      if (!first) {
        setNotice({
          tone: "error",
          text: t("production:floor.scan.none", { code }),
        });
      } else if (found.matches.length === 1) go(first);
      else setMatches(found.matches);
    } catch (caught) {
      if (turn !== latest.current) return;
      setNotice({
        tone: "error",
        text:
          caught instanceof HttpError
            ? inventoryErrorText(caught, t("production:floor.scan.failed"))
            : t("production:floor.scan.failed"),
      });
    } finally {
      if (turn === latest.current) setLooking(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ScanField
        floor
        label={t("production:floor.scan.label")}
        pending={looking}
        onCode={(code) => void onCode(code)}
      />
      <NoticeBar notice={notice} />
      {matches.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="font-medium text-base">
            {t("production:floor.scan.which")}
          </p>
          {matches.map((match) => (
            <PickRow
              key={`${match.type}-${match.id}`}
              floor
              title={match.label}
              detail={match.detail}
              onClick={() => go(match)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function CardsSkeleton() {
  return (
    <div className="grid gap-3 md:grid-cols-2" aria-busy="true">
      <Skeleton className="h-36 w-full" />
      <Skeleton className="h-36 w-full" />
    </div>
  );
}

export function MyWork({
  workspaceId,
  onStation,
}: {
  workspaceId: string;
  onStation: () => void;
}) {
  const { t } = useTranslation();
  const query = useMyWork(workspaceId);
  const endShift = useEndShift(workspaceId);
  const { canReportWorkOrders, canReadPeople } = useWorkspacePermission();
  const peopleOn = useWorkspaceApps(workspaceId).isEnabled("people");
  const clock = useClock(workspaceId, peopleOn && canReadPeople()).data;
  const clockOut = useClockMutation(workspaceId);
  // Asked once, before the shift ends: a device locks right after it.
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  if (!query.data) {
    return query.isError ? (
      <LoadError onRetry={() => void query.refetch()} />
    ) : (
      <CardsSkeleton />
    );
  }
  const { running, assigned, recent, todaySeconds, stationToday } = query.data;
  const above = new Set([...running, ...assigned].map(({ id }) => id));
  const lately = recent.filter(({ id }) => !above.has(id));
  const clockedIn = clock?.open && !clock.open.forgotten ? clock.open : null;
  const stop = async (andClockOut = false) => {
    setNotice(null);
    try {
      if (andClockOut) await clockOut.mutateAsync({ to: "out" });
      const { queued, data } = await endShift.mutateAsync(
        t("production:floor.shift.end"),
      );
      setNotice({
        tone: "success",
        text: queued
          ? t("production:floor.savedOnDevice")
          : t("production:floor.shift.ended", { count: data?.stopped ?? 0 }),
      });
      setAsking(false);
    } catch (caught) {
      setNotice({
        tone: "error",
        text:
          caught instanceof HttpError
            ? inventoryErrorText(caught, t("production:floor.failed"))
            : t("production:floor.unreachable"),
      });
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <NoticeBar notice={notice} />
      <FloorCards
        workspaceId={workspaceId}
        title={t("production:floor.mine.running")}
        cards={running}
      />
      <FloorCards
        workspaceId={workspaceId}
        title={t("production:floor.mine.assigned")}
        cards={assigned}
        // Their own work may be what runs now.
        empty={
          running.length === 0 ? t("production:floor.mine.nothing") : undefined
        }
      />
      {stationToday ? (
        // A long station name wraps on a phone: it is what they look for.
        <Button
          variant="outline"
          className={cn(
            BIG_BUTTON,
            "h-auto min-h-14 whitespace-normal py-3 sm:h-auto",
          )}
          onClick={onStation}
        >
          <Factory aria-hidden />
          <span className="min-w-0 break-words">
            {t("production:floor.mine.stationToday", {
              name: stationToday.name,
            })}
          </span>
        </Button>
      ) : (
        assigned.length === 0 &&
        running.length === 0 && (
          <Button variant="outline" className={BIG_BUTTON} onClick={onStation}>
            <Factory aria-hidden />
            {t("production:floor.mine.toStation")}
          </Button>
        )
      )}
      <FloorCards
        workspaceId={workspaceId}
        title={t("production:floor.mine.recent")}
        // Work left unfinished comes before what is done.
        cards={[
          ...lately.filter((card) => isOpen(card.status)),
          ...lately.filter((card) => !isOpen(card.status)),
        ]}
      />
      {canReportWorkOrders() && asking && clock && clockedIn && (
        <section
          aria-label={t("production:floor.shift.end")}
          className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
        >
          <p className="text-base">
            {t("people:clock.inSince", {
              time: clockText(clockedIn.clockIn, clock.timeZone),
            })}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Button
              className={BIG_BUTTON}
              loading={clockOut.isPending || endShift.isPending}
              onClick={() => void stop(true)}
            >
              <LogOut aria-hidden />
              {t("production:floor.shift.endAndClockOut")}
            </Button>
            <Button
              variant="outline"
              className={BIG_BUTTON}
              disabled={clockOut.isPending || endShift.isPending}
              onClick={() => void stop()}
            >
              {t("production:floor.shift.endOnly")}
            </Button>
          </div>
        </section>
      )}
      {canReportWorkOrders() && !(asking && clockedIn) && (
        <section className="flex flex-col gap-3 border-border border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-base">
            {t("production:floor.shift.today", {
              time: formatLoggedTime(todaySeconds, t),
            })}
          </p>
          <Button
            variant="outline"
            className="h-14 text-base sm:h-14 sm:w-auto sm:px-6 sm:text-base"
            disabled={running.length === 0}
            loading={endShift.isPending}
            onClick={() => (clockedIn ? setAsking(true) : void stop())}
          >
            <LogOut aria-hidden />
            {t("production:floor.shift.end")}
          </Button>
        </section>
      )}
    </div>
  );
}

function StationState({ center }: { center: FloorWorkCenter }) {
  const { t } = useTranslation();
  if (center.down) {
    return (
      <Badge variant="error" className="text-sm sm:text-sm">
        <CircleAlert aria-hidden />
        {t("production:floor.station.down")}
      </Badge>
    );
  }
  return center.maintained ? (
    <Badge variant="warning" className="text-sm sm:text-sm">
      <Wrench aria-hidden />
      {t("production:floor.station.maintained")}
    </Badge>
  ) : null;
}

/** The queue of the work center this device stands at. */
function Station({
  workspaceId,
  stationId,
  fromPlan = false,
  onChoose,
}: {
  workspaceId: string;
  stationId: string | null;
  /** The station is the one the staffing plan gives the person today. */
  fromPlan?: boolean;
  onChoose: (id: string | null) => void;
}) {
  const { t } = useTranslation();
  const centers = useFloorWorkCenters(workspaceId);
  const center = centers.data?.workCenters.find(({ id }) => id === stationId);
  const { canReportWorkOrders } = useWorkspacePermission();
  const maintenanceOn = useWorkspaceApps(workspaceId).isEnabled("maintenance");
  const [reporting, setReporting] = useState(false);
  const queue = useFloorQueue(
    workspaceId,
    { workCenterId: stationId ?? "" },
    Boolean(center),
  );

  if (!centers.data) {
    return centers.isError ? (
      <LoadError onRetry={() => void centers.refetch()} />
    ) : (
      <CardsSkeleton />
    );
  }
  if (!center) {
    return (
      <section className="flex flex-col gap-3">
        <div>
          <h2 className="font-semibold text-lg">
            {t("production:floor.station.choose")}
          </h2>
          <p className="text-base text-muted-foreground">
            {t("production:floor.station.remembered")}
          </p>
        </div>
        {centers.data.workCenters.length === 0 ? (
          <FloorEmpty>{t("production:floor.station.none")}</FloorEmpty>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {centers.data.workCenters.map((option) => (
              <li key={option.id}>
                <PickRow
                  floor
                  icon={<MapPin aria-hidden />}
                  title={option.name}
                  detail={[
                    option.site?.name,
                    option.down && t("production:floor.station.down"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={t("production:floor.station.open", {
                    count: option.ready + option.running + option.waiting,
                  })}
                  onClick={() => onChoose(option.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  const cards = queue.data?.cards ?? [];
  const of = (...statuses: string[]) =>
    cards.filter((card) => statuses.includes(card.status));
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="break-words font-semibold text-xl">{center.name}</h2>
          <StationState center={center} />
          {fromPlan && (
            <p className="basis-full text-muted-foreground text-sm">
              {t("production:floor.station.fromPlan")}
            </p>
          )}
          {center.machine && (
            <MachineStateBadge
              state={center.machine.state}
              className="text-sm sm:text-sm"
            />
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {maintenanceOn && canReportWorkOrders() && !center.down && (
            <Button
              variant="outline"
              size="xl"
              className="h-12 text-base sm:h-12"
              onClick={() => setReporting(true)}
            >
              <CircleAlert aria-hidden />
              {t("production:floor.down.open")}
            </Button>
          )}
          <Button
            variant="outline"
            size="xl"
            className="h-12 text-base sm:h-12"
            onClick={() => onChoose(null)}
          >
            {t("production:floor.station.change")}
          </Button>
        </div>
      </div>
      {reporting && !center.down && (
        <MachineDownPanel
          workspaceId={workspaceId}
          workCenterId={center.id}
          name={center.name}
          onClose={() => setReporting(false)}
        />
      )}
      {!queue.data ? (
        queue.isError ? (
          <LoadError onRetry={() => void queue.refetch()} />
        ) : (
          <CardsSkeleton />
        )
      ) : cards.length === 0 ? (
        <FloorEmpty>{t("production:floor.station.empty")}</FloorEmpty>
      ) : (
        <>
          <FloorCards
            workspaceId={workspaceId}
            title={t("production:floor.station.now")}
            cards={of("in_progress", "paused")}
            place={false}
          />
          <FloorCards
            workspaceId={workspaceId}
            title={t("production:floor.station.next")}
            cards={of("ready")}
            place={false}
          />
          <FloorCards
            workspaceId={workspaceId}
            title={t("production:floor.station.later")}
            cards={of("waiting")}
            place={false}
          />
        </>
      )}
    </div>
  );
}
