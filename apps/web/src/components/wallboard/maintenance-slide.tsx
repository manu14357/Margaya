import { CircleAlert, CircleCheck, Wrench } from "lucide-react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { WallboardSlideContent } from "@/fetchers/wallboard/wallboards";
import { cn } from "@/lib/cn";
import { formatTileValue } from "@/lib/wallboard/rotation";
import { fitText } from "./fit-rows";

type Scoreboard = NonNullable<WallboardSlideContent["scoreboard"]>;
type Center = Scoreboard["workCenters"][number];

function Count({
  label,
  value,
  alert,
  locale,
}: {
  label: string;
  value: number;
  alert?: boolean;
  locale: string;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="truncate text-[0.75em] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "font-semibold text-[1.4em] tabular-nums lg:text-[2.4em] lg:leading-tight",
          alert && value > 0 && "text-destructive",
        )}
      >
        {formatTileValue(value, locale)}
      </dd>
    </div>
  );
}

function CenterCard({
  center,
  timeZone,
  locale,
}: {
  center: Center;
  timeZone: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const alert = center.state === "alert";
  const day = (at: string) =>
    new Date(at).toLocaleDateString(locale, {
      timeZone,
      month: "short",
      day: "numeric",
    });
  return (
    <li
      className={cn(
        "min-h-0 min-w-0 overflow-hidden rounded-xl border-2 border-border bg-card px-3 py-2 lg:px-[0.8vw] lg:py-[0.6vw] lg:[container-type:size]",
        alert && "border-destructive",
      )}
    >
      {/* A wall gives each card a share of the screen: the figures sit in the
         middle of it, large enough to read across the room. */}
      <div
        className="flex h-full min-h-0 flex-col gap-2 lg:justify-center lg:gap-[0.4em] lg:text-(length:--fit)"
        style={{ "--fit": fitText(8) } as CSSProperties}
      >
        <h2 className="flex items-center justify-between gap-2 font-semibold text-[1.15em]">
          <span className="min-w-0 truncate">{center.name}</span>
          {/* Words next to the colour: never colour alone. */}
          <span
            className={cn(
              "flex shrink-0 items-center gap-1 text-[0.8em]",
              alert ? "text-destructive" : "text-success-foreground",
            )}
          >
            {center.down ? (
              <Wrench className="size-[1em]" aria-hidden />
            ) : alert ? (
              <CircleAlert className="size-[1em]" aria-hidden />
            ) : (
              <CircleCheck className="size-[1em]" aria-hidden />
            )}
            {center.down
              ? t("wallboard:screen.scoreboard.down")
              : alert
                ? t("wallboard:screen.scoreboard.overdue")
                : t("wallboard:screen.scoreboard.ok")}
          </span>
        </h2>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-[repeat(4,minmax(0,auto))]">
          <Count
            label={t("wallboard:screen.scoreboard.overdueCount")}
            value={center.overdue}
            alert
            locale={locale}
          />
          <Count
            label={t("wallboard:screen.scoreboard.dueToday")}
            value={center.dueToday}
            locale={locale}
          />
          <Count
            label={t("wallboard:screen.scoreboard.dueSoon")}
            value={center.dueSoon}
            locale={locale}
          />
          <Count
            label={t("wallboard:screen.scoreboard.repairs")}
            value={center.unplanned}
            locale={locale}
          />
        </dl>
        <p className="truncate text-[0.8em] text-muted-foreground">
          {center.lastCompletedAt
            ? t("wallboard:screen.scoreboard.lastDone", {
                date: day(center.lastCompletedAt),
              })
            : t("wallboard:screen.scoreboard.neverDone")}
        </p>
      </div>
    </li>
  );
}

/**
 * The maintenance scoreboard: each work center's down state and preventive
 * backlog, those that need someone first.
 */
export function MaintenanceSlide({
  scoreboard,
  timeZone,
  locale,
}: {
  scoreboard: Scoreboard;
  timeZone: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const { workCenters } = scoreboard;
  if (workCenters.length === 0) {
    return (
      <p className="m-auto text-muted-foreground">
        {t("wallboard:screen.scoreboard.empty")}
      </p>
    );
  }
  // Every card gets an equal share of a wall; smaller screens scroll.
  const columns =
    workCenters.length === 1 ? 1 : workCenters.length <= 4 ? 2 : 3;
  const rows = Math.ceil(workCenters.length / columns);
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 lg:gap-[0.6vw]">
      <ul
        className="grid min-h-0 flex-1 auto-rows-max gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-(--columns) lg:grid-rows-(--rows) lg:gap-[1vw] lg:overflow-hidden"
        style={
          {
            "--columns": `repeat(${columns}, minmax(0, 1fr))`,
            "--rows": `repeat(${rows}, minmax(0, 1fr))`,
          } as CSSProperties
        }
        data-slot="wallboard-scoreboard"
      >
        {workCenters.map((center, position) => (
          <CenterCard
            // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
            key={position}
            center={center}
            timeZone={timeZone}
            locale={locale}
          />
        ))}
      </ul>
      {scoreboard.hiddenCount > 0 && (
        <p className="shrink-0 text-[0.8em] text-muted-foreground">
          {t("wallboard:screen.scoreboard.moreCenters", {
            count: scoreboard.hiddenCount,
          })}
        </p>
      )}
    </div>
  );
}
