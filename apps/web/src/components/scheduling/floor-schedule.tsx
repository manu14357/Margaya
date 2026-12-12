import { Link } from "@tanstack/react-router";
import { CircleAlert, MapPin, Wrench } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FloorEmpty } from "@/components/inventory/scan-floor";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { BIG_BUTTON, FloorCardLink } from "@/components/production/floor-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  FloorPlannedCard,
  FloorScheduleCenter,
} from "@/fetchers/scheduling/schedule";
import { useFloorSchedule } from "@/hooks/queries/scheduling/use-schedule";
import { formatRelativeTime } from "@/lib/format";
import { readStation } from "@/lib/production-floor";
import { addDays, dayOf } from "@/lib/schedule/zoned";
import { useMinute } from "./schedule-ui";
import { useScheduleFormat } from "./schedule-words";

/** When something starts, as large words: "2:30 PM", with the day if later. */
function useStartWords(timeZone: string, now: number) {
  const { t } = useTranslation();
  const format = useScheduleFormat(timeZone);
  const today = dayOf(now, timeZone);
  return (start: string | null): { time: string; day: string | null } => {
    if (!start) return { time: "—", day: t("scheduling:floor.unplanned") };
    const day = dayOf(Date.parse(start), timeZone);
    return {
      time: format.time(start),
      day:
        day <= today
          ? null
          : day === addDays(today, 1)
            ? t("scheduling:floor.tomorrow")
            : format.weekday(day),
    };
  };
}

function NextRow({
  workspaceId,
  card,
  when,
}: {
  workspaceId: string;
  card: FloorPlannedCard;
  when: { time: string; day: string | null };
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
      params={{ workspaceId, operationId: card.id }}
      className="flex min-h-16 min-w-0 items-center gap-4 px-4 py-3 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="w-24 shrink-0 tabular-nums">
        <span className="block font-semibold text-base">{when.time}</span>
        {when.day && (
          <span className="block text-muted-foreground text-sm">
            {when.day}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words font-medium text-base leading-snug">
          {card.name}
        </span>
        <span className="block break-words text-muted-foreground text-sm">
          {[card.order.number, card.item.name].join(" · ")}
        </span>
      </span>
      {card.plannedLate && (
        <Badge variant="error" className="shrink-0 text-sm sm:text-sm">
          <CircleAlert aria-hidden />
          {t("scheduling:parts.late")}
        </Badge>
      )}
    </Link>
  );
}

function Center({
  workspaceId,
  center,
  yours,
  now,
}: {
  workspaceId: string;
  center: FloorScheduleCenter;
  yours: boolean;
  now: number;
}) {
  const { t } = useTranslation();
  const words = useStartWords(center.timeZone, now);
  const more = center.waitingCount - center.next.length;
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="break-words font-semibold text-xl">{center.name}</h2>
        {yours && (
          <Badge variant="success" className="text-sm sm:text-sm">
            <MapPin aria-hidden />
            {t("scheduling:floor.yours")}
          </Badge>
        )}
        {center.down ? (
          <Badge variant="error" className="text-sm sm:text-sm">
            <CircleAlert aria-hidden />
            {t("production:floor.station.down")}
          </Badge>
        ) : (
          center.maintained && (
            <Badge variant="warning" className="text-sm sm:text-sm">
              <Wrench aria-hidden />
              {t("production:floor.station.maintained")}
            </Badge>
          )
        )}
      </div>
      {center.running.length > 0 && (
        <>
          <h3 className="font-semibold text-base">
            {t("scheduling:floor.now")}
          </h3>
          <ul className="grid gap-3 md:grid-cols-2">
            {center.running.map((card) => (
              <li key={card.id} className="min-w-0">
                <FloorCardLink
                  workspaceId={workspaceId}
                  card={card}
                  place={false}
                />
              </li>
            ))}
          </ul>
        </>
      )}
      {center.next.length > 0 ? (
        <>
          {center.running.length > 0 && (
            <h3 className="font-semibold text-base">
              {t("scheduling:floor.next")}
            </h3>
          )}
          <ul className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border bg-card">
            {center.next.map((card) => (
              <li key={card.id}>
                <NextRow
                  workspaceId={workspaceId}
                  card={card}
                  when={words(card.plannedStart)}
                />
              </li>
            ))}
          </ul>
          {more > 0 && (
            <p className="text-muted-foreground text-sm">
              {t("scheduling:floor.more", { count: more })}
            </p>
          )}
        </>
      ) : (
        center.running.length === 0 && (
          <FloorEmpty>{t("scheduling:floor.nothing")}</FloorEmpty>
        )
      )}
    </section>
  );
}

/** What comes next at each work center, and when. Read only. */
export function FloorSchedule({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const now = useMinute();
  const schedule = useFloorSchedule(workspaceId);
  const [all, setAll] = useState(false);
  const { data } = schedule;
  if (!data) {
    return schedule.isError ? (
      <LoadError onRetry={() => void schedule.refetch()} />
    ) : (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  const { workCenters, stationId, plannedAt } = data;
  const known = (id: string | null) =>
    workCenters.some((center) => center.id === id);
  // Where the planner put the person; else where this device stands.
  const atDevice = readStation(workspaceId);
  const here = [stationId, atDevice].find(known) ?? null;
  const shown =
    here && !all
      ? workCenters.filter(({ id }) => id === here)
      : [...workCenters].sort(
          (a, b) => Number(b.id === here) - Number(a.id === here),
        );
  return (
    <div className="flex flex-col gap-8">
      <p className="text-base text-muted-foreground">
        {plannedAt
          ? t("scheduling:floor.planned", {
              ago: formatRelativeTime(plannedAt, i18n.language),
            })
          : t("scheduling:floor.noPlan")}
      </p>
      {workCenters.length === 0 ? (
        <FloorEmpty>{t("production:floor.station.none")}</FloorEmpty>
      ) : (
        shown.map((center) => (
          <Center
            key={center.id}
            workspaceId={workspaceId}
            center={center}
            yours={center.id === stationId}
            now={now}
          />
        ))
      )}
      {here && workCenters.length > 1 && (
        <Button
          variant="outline"
          className={BIG_BUTTON}
          onClick={() => setAll(!all)}
        >
          {all ? t("scheduling:floor.mine") : t("scheduling:floor.all")}
        </Button>
      )}
    </div>
  );
}
