import { CircleAlert, Wrench } from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { WallboardSlideContent } from "@/fetchers/wallboard/wallboards";
import { cn } from "@/lib/cn";
import { dayOf, daysBetween } from "@/lib/schedule/zoned";
import { formatClock, formatTileValue } from "@/lib/wallboard/rotation";

type Schedule = NonNullable<WallboardSlideContent["schedule"]>;
type Center = Schedule["workCenters"][number];

/** The column of times: as wide as "10:00 AM" at the screen's own size. */
const TIME = "w-[5.5em] shrink-0 whitespace-nowrap";

/** When the plan starts it, with the day when that isn't today. */
function Start({
  start,
  timeZone,
  locale,
}: {
  start: string | null;
  timeZone: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const at = start ? new Date(start) : null;
  const today = dayOf(Date.now(), timeZone);
  const day = at && dayOf(at.getTime(), timeZone);
  return (
    <span className={cn(TIME, "font-semibold tabular-nums")}>
      {at ? formatClock(at, timeZone, locale) : "–"}
      <span className="block font-normal text-[0.75em] text-muted-foreground">
        {!at
          ? t("wallboard:screen.schedule.unplanned")
          : day && day > today
            ? at.toLocaleDateString(
                locale,
                // A weekday is clear within a week; later, the date.
                daysBetween(today, day) < 7
                  ? { timeZone, weekday: "long" }
                  : { timeZone, month: "short", day: "numeric" },
              )
            : null}
      </span>
    </span>
  );
}

/**
 * How many rows of a list wrapped into a column out of sight: a row starts
 * further right than the first one. Counted again when the list resizes.
 */
function useWrappedRows(
  list: RefObject<HTMLUListElement | null>,
  key: unknown,
) {
  const [wrapped, setWrapped] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the rows; a new set is measured again
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) {
      setWrapped(0);
      return;
    }
    const measure = () => {
      const rows = [...element.children] as HTMLElement[];
      const left = rows[0]?.offsetLeft ?? 0;
      setWrapped(rows.filter((row) => row.offsetLeft > left).length);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, key]);
  return wrapped;
}

function CenterCard({ center, locale }: { center: Center; locale: string }) {
  const { t } = useTranslation();
  const quiet = center.running.length === 0 && center.next.length === 0;
  const nextList = useRef<HTMLUListElement>(null);
  // Rows the card has no room for are as hidden as those never sent.
  const wrapped = useWrappedRows(nextList, center.next);
  const more = center.moreCount + wrapped;
  return (
    <li
      className={cn(
        "flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden rounded-xl border-2 border-border bg-card px-3 py-2 lg:gap-[0.4vw] lg:px-[0.8vw] lg:py-[0.6vw]",
        center.down && "border-destructive",
        // Nothing planned: still there, but out of the way.
        center.idle && "border-dashed bg-transparent opacity-60",
      )}
      data-idle={center.idle || undefined}
    >
      <h2 className="flex items-center justify-between gap-2 font-semibold text-[1.15em]">
        <span className="min-w-0 truncate">{center.name}</span>
        {(center.down || center.maintained) && (
          <span
            className={cn(
              "flex shrink-0 items-center gap-1 text-[0.8em]",
              center.down ? "text-destructive" : "text-[var(--priority-high)]",
            )}
          >
            <Wrench className="size-[1em]" aria-hidden />
            {center.down
              ? t("wallboard:screen.queue.down")
              : t("wallboard:screen.queue.maintained")}
          </span>
        )}
      </h2>
      {center.running.length > 0 && (
        <ul
          aria-label={t("wallboard:screen.queue.now")}
          className="flex flex-col gap-1.5 rounded-lg bg-primary/10 px-2 py-1.5 lg:gap-[0.3vw] lg:px-[0.5vw] lg:py-[0.35vw]"
        >
          {center.running.map((card, position) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
            <li key={position} className="flex min-w-0 gap-2">
              <span className={cn(TIME, "font-semibold text-primary")}>
                {t("wallboard:screen.queue.now")}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {card.operation}
                </span>
                <span className="block truncate text-[0.8em] text-muted-foreground">
                  {card.order} ·{" "}
                  {t("wallboard:screen.queue.pieces", {
                    good: formatTileValue(Number(card.good), locale),
                    target: formatTileValue(Number(card.target), locale),
                    unit: card.unit,
                  })}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {center.next.length > 0 && (
        <ul
          ref={nextList}
          aria-label={t("wallboard:screen.queue.next")}
          // What doesn't fit whole wraps into a column out of sight, so no row
          // is ever cut in half.
          className="flex min-h-0 flex-col flex-wrap content-start gap-x-8 gap-y-1.5 overflow-hidden px-2 lg:flex-1 lg:gap-y-[0.4vw] lg:px-[0.5vw]"
        >
          {center.next.map((card, position) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
            <li key={position} className="flex w-full min-w-0 gap-2">
              <Start
                start={card.start}
                timeZone={center.timeZone}
                locale={locale}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {card.operation}
                </span>
                <span className="block truncate text-[0.8em] text-muted-foreground">
                  {card.order} · {card.itemName}
                </span>
              </span>
              {card.plannedLate && (
                <span className="flex shrink-0 items-center gap-1 self-start font-semibold text-[0.8em] text-destructive">
                  <CircleAlert className="size-[1em]" aria-hidden />
                  {t("wallboard:screen.schedule.late")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {quiet && (
        <p className="text-muted-foreground">
          {center.idle
            ? t("wallboard:screen.schedule.nothingPlanned")
            : t("wallboard:screen.queue.nothingNext")}
        </p>
      )}
      {more > 0 && (
        <p className="px-2 text-[0.8em] text-muted-foreground lg:px-[0.5vw]">
          {t("wallboard:screen.more", { count: more })}
        </p>
      )}
    </li>
  );
}

/**
 * Every work center: what runs now and when the next starts. Those with
 * nothing planned come last, dimmed.
 */
export function ScheduleSlide({
  schedule,
  locale,
}: {
  schedule: Schedule;
  locale: string;
}) {
  const { t } = useTranslation();
  const { workCenters } = schedule;
  // Every card gets an equal share of a wall; smaller screens scroll.
  const columns =
    workCenters.length === 1 ? 1 : workCenters.length <= 4 ? 2 : 3;
  const rows = Math.ceil(workCenters.length / columns);
  if (workCenters.length === 0) {
    return (
      <p className="m-auto text-muted-foreground">
        {t("wallboard:screen.schedule.empty")}
      </p>
    );
  }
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
        data-slot="wallboard-schedule"
      >
        {workCenters.map((center, position) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: screen rows carry no ids
          <CenterCard key={position} center={center} locale={locale} />
        ))}
      </ul>
      {(schedule.hiddenCount > 0 || !schedule.plannedAt) && (
        <p className="shrink-0 text-[0.8em] text-muted-foreground">
          {!schedule.plannedAt
            ? t("wallboard:screen.schedule.noPlan")
            : t("wallboard:screen.schedule.moreCenters", {
                count: schedule.hiddenCount,
              })}
        </p>
      )}
    </div>
  );
}
