import { Link } from "@tanstack/react-router";
import {
  CircleAlert,
  CircleCheck,
  Maximize,
  Minimize,
  MonitorPlay,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { Scoreboard as ScoreboardData } from "@/fetchers/maintenance/maintenance";
import { useMaintenanceScoreboard } from "@/hooks/queries/maintenance/use-maintenance";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { formatWhen } from "@/lib/maintenance/datetime";
import { scoreboardOrder } from "@/lib/maintenance/scoreboard-order";
import { MachineStateBadge } from "./machine-state";
import { EmptyState, HeaderAction, LoadError } from "./maintenance-common";

type Item = ScoreboardData["items"][number];

export default function ScoreboardPage({
  workspaceId,
}: {
  workspaceId: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="maintenance">
      <Scoreboard workspaceId={workspaceId} />
    </AppGate>
  );
}

/** Follows the board element in and out of the browser's full screen. */
function useFullScreen(target: React.RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement === target.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [target]);
  const supported =
    typeof document !== "undefined" && Boolean(document.fullscreenEnabled);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void target.current?.requestFullscreen?.();
  };
  return { on, supported, toggle };
}

function Scoreboard({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const board = useMaintenanceScoreboard(workspaceId);
  const boardRef = useRef<HTMLDivElement>(null);
  const fullScreen = useFullScreen(boardRef);
  const back = (
    <TopBarBack
      label={t("maintenance:title")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance"
          params={{ workspaceId }}
        />
      }
    />
  );
  const fullLabel = fullScreen.on
    ? t("maintenance:scoreboard.exitFullScreen")
    : t("maintenance:scoreboard.fullScreen");

  const items = board.data ? scoreboardOrder(board.data.items) : [];
  const totals = {
    down: items.filter((item) => item.down).length,
    alert: items.filter((item) => item.state === "alert").length,
    overdue: items.reduce((sum, item) => sum + item.overdue, 0),
    dueToday: items.reduce((sum, item) => sum + item.dueToday, 0),
  };

  let body: React.ReactNode;
  if (board.isPending) {
    body = (
      <div
        role="status"
        aria-busy="true"
        aria-label={t("maintenance:common.loading")}
        className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
      >
        {["a", "b", "c", "d"].map((key) => (
          <Skeleton key={key} className="h-44 rounded-xl" />
        ))}
      </div>
    );
  } else if (board.isError) {
    body = <LoadError onRetry={() => void board.refetch()} />;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon={<MonitorPlay aria-hidden />}
        title={t("maintenance:scoreboard.emptyTitle")}
        description={t("maintenance:scoreboard.emptyDescription")}
      />
    );
  } else {
    body = (
      <>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <dl className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
            <SummaryTile
              label={t("maintenance:kpis.downNow")}
              value={totals.down}
              alarm={totals.down > 0}
            />
            <SummaryTile
              label={t("maintenance:scoreboard.alert")}
              value={totals.alert}
              alarm={totals.alert > 0}
            />
            <SummaryTile
              label={t("maintenance:kpis.preventiveOverdue")}
              value={totals.overdue}
              alarm={totals.overdue > 0}
            />
            <SummaryTile
              label={t("maintenance:kpis.preventiveDueToday")}
              value={totals.dueToday}
            />
          </dl>
        </div>
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {t("maintenance:scoreboard.updated", {
            time: formatDate(
              board.data.generatedAt,
              { hour: "numeric", minute: "2-digit" },
              i18n.language,
            ),
          })}
        </p>
        <ul
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
          aria-label={t("maintenance:scoreboard.title")}
        >
          {items.map((item) => (
            <ScoreTile key={item.workCenter.id} item={item} />
          ))}
        </ul>
      </>
    );
  }

  return (
    <>
      <PageTitle title={t("maintenance:scoreboard.title")} />
      <WorkspaceLayout
        title={t("maintenance:scoreboard.title")}
        back={back}
        headerActions={
          fullScreen.supported ? (
            <HeaderAction
              icon={fullScreen.on ? Minimize : Maximize}
              variant="outline"
              label={fullLabel}
              onClick={fullScreen.toggle}
            />
          ) : undefined
        }
      >
        <div
          ref={boardRef}
          className={cn(
            "space-y-4 bg-background p-3 sm:p-4",
            fullScreen.on && "h-full overflow-auto p-6 [&_li]:text-[1.05em]",
          )}
        >
          {fullScreen.on && (
            <div className="flex items-center justify-between gap-2">
              <h1 className="font-semibold text-2xl tracking-tight">
                {t("maintenance:scoreboard.title")}
              </h1>
              <Button size="sm" variant="outline" onClick={fullScreen.toggle}>
                <Minimize aria-hidden />
                {t("maintenance:scoreboard.exitFullScreen")}
              </Button>
            </div>
          )}
          {body}
        </div>
      </WorkspaceLayout>
    </>
  );
}

function SummaryTile({
  label,
  value,
  alarm = false,
}: {
  label: string;
  value: number;
  alarm?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col-reverse gap-0.5 rounded-xl border bg-card px-3 py-2">
      <dt className="truncate text-muted-foreground text-xs">{label}</dt>
      <dd
        className={cn(
          "font-semibold text-3xl tabular-nums",
          alarm && "text-destructive-foreground",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

// A wallboard tile: a 4px edge in the state's hue (red down, amber needs
// attention, green on track), the state written out, and big counts.
function ScoreTile({ item }: { item: Item }) {
  const { t, i18n } = useTranslation();
  const edge = item.down
    ? "border-s-destructive bg-destructive/4 dark:bg-destructive/8"
    : item.state === "alert"
      ? "border-s-warning"
      : "border-s-(--status-completed)";
  const counts: [string, number, boolean][] = [
    [t("maintenance:kpis.overdue"), item.overdue, item.overdue > 0],
    [t("maintenance:kpis.dueToday"), item.dueToday, false],
    [t("maintenance:kpis.dueSoon"), item.dueSoon, false],
    [t("maintenance:scoreboard.unplanned"), item.unplanned, false],
  ];
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-xl border border-s-4 bg-card p-4",
        edge,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 break-words font-semibold text-lg leading-tight">
          {item.workCenter.name}
        </h3>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 font-semibold text-sm",
            item.down
              ? "text-destructive-foreground"
              : "text-(--status-completed-fg)",
          )}
        >
          {item.down ? (
            <CircleAlert aria-hidden className="size-4" />
          ) : (
            <CircleCheck aria-hidden className="size-4" />
          )}
          {item.down
            ? t("maintenance:workCenters.down")
            : t("maintenance:workCenters.up")}
        </span>
      </div>
      {item.down && item.downSince && (
        <p className="-mt-2 text-muted-foreground text-xs">
          {t("maintenance:scoreboard.downSince", {
            time: formatWhen(item.downSince, i18n.language),
          })}
        </p>
      )}
      {item.machine && (
        <p className="-mt-1 flex flex-wrap items-center gap-2 text-muted-foreground text-xs">
          <MachineStateBadge state={item.machine.state} />
          {item.machine.since &&
            t("maintenance:machines.since", {
              time: formatWhen(item.machine.since, i18n.language),
            })}
        </p>
      )}
      <dl className="grid grid-cols-4 gap-2">
        {counts.map(([label, value, alarm]) => (
          <div
            key={label}
            className="flex min-w-0 flex-col-reverse justify-end gap-0.5"
          >
            <dt className="line-clamp-2 text-[11px] text-muted-foreground leading-tight">
              {label}
            </dt>
            <dd
              className={cn(
                "font-semibold text-2xl tabular-nums leading-none",
                alarm && "text-destructive-foreground",
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-border/60 border-t pt-2">
        <span className="min-w-0 text-muted-foreground text-xs">
          {item.lastCompleted
            ? item.lastCompleted.byName
              ? t("maintenance:scoreboard.lastDone", {
                  number: item.lastCompleted.number,
                  time: formatWhen(item.lastCompleted.at, i18n.language),
                  name: item.lastCompleted.byName,
                })
              : t("maintenance:scoreboard.lastDoneNoName", {
                  number: item.lastCompleted.number,
                  time: formatWhen(item.lastCompleted.at, i18n.language),
                })
            : t("maintenance:scoreboard.nothingDone")}
        </span>
        {item.state === "alert" ? (
          <Badge variant="warning">{t("maintenance:scoreboard.alert")}</Badge>
        ) : (
          <span className="text-muted-foreground text-xs">
            {t("maintenance:scoreboard.good")}
          </span>
        )}
      </div>
    </li>
  );
}
