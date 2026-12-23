import {
  CircleAlert,
  Clock,
  type LucideIcon,
  Pause,
  Pin,
  Play,
  Wrench,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { toneStyle } from "@/components/calendar/status-tone";
import { useOperationStatusLabels } from "@/components/production/status";
import type { PlanOperation } from "@/fetchers/scheduling/schedule";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/cn";
import {
  hourTicks,
  nextBar,
  scrollTo,
  showsNow,
  type TimelineScale,
  xOf,
} from "@/lib/schedule/timeline";
import { dayOf } from "@/lib/schedule/zoned";
import { isWeekend, type ScheduleFormat } from "./schedule-words";
import type { Lane, LaneBar } from "./timeline-lanes";

// The drawing of the timeline: rows of bars on a time axis. It only shows;
// pressing a bar opens why it is there.

const TONES: Record<PlanOperation["status"], CSSProperties> = {
  waiting: toneStyle({ tone: "backlog" }),
  ready: toneStyle({ tone: "unstarted" }),
  in_progress: toneStyle({ tone: "started" }),
  paused: toneStyle({ tone: "review" }),
  done: toneStyle({ tone: "completed" }),
  cancelled: toneStyle({ tone: "cancelled" }),
};

/** Diagonal lines: time taken by something that is not a bar. */
const HATCH =
  "bg-[repeating-linear-gradient(135deg,var(--hatch)_0_1px,transparent_1px_6px)]";

/** Pixels a bar needs to hold its own name; a shorter one has it beside it. */
const ROOMY = 44;

export type BarWords = (bar: LaneBar) => string;

/** What matters about a bar first: late, then behind, pinned, its status. */
function barIcon({ operation, order }: LaneBar): {
  icon: LucideIcon;
  className?: string;
} | null {
  if (order?.late) {
    return { icon: CircleAlert, className: "text-destructive-foreground" };
  }
  if (operation.behindTarget) {
    return { icon: Clock, className: "text-warning-foreground" };
  }
  if (operation.pinnedStart) return { icon: Pin };
  if (operation.status === "in_progress") return { icon: Play };
  if (operation.status === "paused") return { icon: Pause };
  return null;
}

type BarProps = {
  bar: LaneBar;
  height: number;
  text: string;
  words: string;
  tabbable: boolean;
  open: boolean;
  onOpen: (operationId: string) => void;
};

const Bar = memo(function Bar({
  bar,
  height,
  text,
  words,
  tabbable,
  open,
  onOpen,
}: BarProps) {
  const icon = barIcon(bar);
  const late = bar.order?.late;
  const roomy = bar.at.width >= ROOMY;
  const beside = !roomy && bar.room >= 40;
  const label = (
    <>
      {icon && (
        <icon.icon
          aria-hidden
          className={cn("size-3 shrink-0", icon.className)}
        />
      )}
      <span className="min-w-0 truncate">{text}</span>
    </>
  );
  return (
    <>
      <button
        type="button"
        data-bar={bar.id}
        tabIndex={tabbable ? 0 : -1}
        title={words}
        aria-label={words}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpen(bar.id)}
        style={{
          ...TONES[bar.operation.status],
          left: bar.at.left,
          width: bar.at.width,
          top: bar.row * height + 5,
          height: height - 4,
        }}
        className={cn(
          "absolute z-[2] flex min-w-0 scroll-ms-(--rail) items-center overflow-clip rounded-md border border-(color:--tone)/45 bg-(color:--tone-tint) text-start font-medium text-(color:--tone-fg) text-xs outline-none transition-[opacity,border-color] hover:border-(color:--tone) focus-visible:ring-2 focus-visible:ring-ring",
          late && "border-destructive/60 hover:border-destructive",
          open && "ring-2 ring-ring",
          bar.startsBefore && "rounded-s-none border-s-0",
          bar.endsAfter && "rounded-e-none border-e-0",
          bar.faded && "opacity-30",
        )}
      >
        {roomy && (
          // Stays beside the names while its bar is scrolled under them.
          <span className="sticky start-(--rail) flex min-w-0 max-w-full items-center gap-1 px-1.5 pb-0.5">
            {label}
          </span>
        )}
        <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px]">
          {bar.work.map((part) => (
            <span
              key={part.left}
              className="absolute inset-y-0 rounded-full bg-(color:--tone)"
              style={{ left: part.left, width: Math.max(2, part.width) }}
            />
          ))}
        </span>
      </button>
      {beside && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute z-[2] flex items-center gap-1 pb-0.5 text-foreground text-xs",
            bar.faded && "opacity-30",
          )}
          style={{
            left: bar.at.left + bar.at.width + 5,
            maxWidth: bar.room - 10,
            top: bar.row * height + 5,
            height: height - 4,
          }}
        >
          {label}
        </span>
      )}
    </>
  );
});

function Axis({
  scale,
  today,
  format,
}: {
  scale: TimelineScale;
  today: string;
  format: ScheduleFormat;
}) {
  const days = scale.zoom === "day";
  const months = useMemo(() => {
    const bands: { day: string; left: number; width: number }[] = [];
    for (const { day, left, width } of scale.days) {
      const last = bands.at(-1);
      if (last && last.day.slice(0, 7) === day.slice(0, 7)) last.width += width;
      else bands.push({ day, left, width });
    }
    return bands;
  }, [scale]);
  const ticks = useMemo(() => hourTicks(scale), [scale]);
  const bands = days ? scale.days : months;

  return (
    <div className="relative h-14 shrink-0" style={{ width: scale.width }}>
      {bands.map(({ day, left, width }) => (
        <div
          key={day}
          className="absolute top-0 flex h-7 items-center overflow-clip border-border border-e border-b"
          style={{ left, width }}
        >
          {width > 90 && (
            <span
              className={cn(
                "sticky start-(--rail) truncate px-2 font-semibold text-foreground text-xs",
                days && day === today && "text-(color:--today)",
              )}
            >
              {days ? format.weekday(day) : format.month(day)}
            </span>
          )}
        </div>
      ))}
      {days
        ? ticks.map(({ instant, left }) => (
            <span
              key={instant}
              className="absolute bottom-0 flex h-7 items-center border-border/70 border-s ps-1.5 text-[11px] text-muted-foreground tabular-nums"
              style={{ left }}
            >
              {format.hour(instant)}
            </span>
          ))
        : scale.days.map(({ day, left, width }) => (
            <span
              key={day}
              data-today={day === today || undefined}
              className={cn(
                "absolute bottom-0 flex h-7 items-center justify-center gap-1 border-border/70 border-e text-[11px] text-muted-foreground tabular-nums",
                isWeekend(day) && "bg-(color:--weekend-tint)",
              )}
              style={{ left, width }}
            >
              {scale.zoom === "week" && format.weekdayName(day)}
              <span
                className={cn(
                  day === today &&
                    "rounded-full bg-(color:--today) px-1.5 py-px font-semibold text-background",
                )}
              >
                {format.dayNumber(day)}
              </span>
            </span>
          ))}
    </div>
  );
}

/** The lines of the days, behind every row. */
function Grid({ scale }: { scale: TimelineScale }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-y-0"
      style={{ left: "var(--rail)", width: scale.width }}
    >
      {scale.days.map(({ day, left, width }) => (
        <span
          key={day}
          className="absolute inset-y-0 border-border/70 border-e"
          style={{ left, width }}
        />
      ))}
      {hourTicks(scale).map(({ instant, hour, left }) =>
        hour === 0 ? null : (
          <span
            key={instant}
            className="absolute inset-y-0 border-border/35 border-s"
            style={{ left }}
          />
        ),
      )}
    </div>
  );
}

function Shading({ lane, label }: { lane: Lane; label: ChartLabels }) {
  return (
    <>
      {lane.closed.map(({ key, left, width }) => (
        <span
          key={key}
          aria-hidden
          data-closed
          className="absolute inset-y-0 bg-muted-foreground/7"
          style={{ left, width }}
        />
      ))}
      {lane.busy.map(({ key, left, width }) => (
        <span
          key={key}
          title={label.busy}
          className={cn(
            "absolute inset-y-1 rounded-md border border-border [--hatch:var(--border)]",
            HATCH,
          )}
          style={{ left, width }}
        >
          <span className="sr-only">{label.busy}</span>
        </span>
      ))}
      {lane.closures.map(({ key, left, width, kind, order }) => {
        const text =
          (kind === "down" ? label.down : label.maintenance) +
          (order ? ` · ${order.number}` : "");
        return (
          <span
            key={key}
            title={text}
            className={cn(
              "absolute inset-y-1 z-[1] flex items-center overflow-clip rounded-md border border-warning/50 bg-warning/8 text-warning-foreground text-xs [--hatch:color-mix(in_srgb,var(--warning)_35%,transparent)]",
              HATCH,
            )}
            style={{ left, width }}
          >
            <span className="sticky start-(--rail) flex min-w-0 max-w-full items-center gap-1 px-1.5">
              <Wrench aria-hidden className="size-3 shrink-0" />
              <span className={cn("truncate", width < 60 && "sr-only")}>
                {text}
              </span>
            </span>
          </span>
        );
      })}
    </>
  );
}

type ChartLabels = {
  chart: string;
  /** Over the column of names. */
  rail: string;
  down: string;
  maintenance: string;
  busy: string;
  now: string;
  due: string;
};

export type TimelineHandle = { toNow: () => void };

export function TimelineChart({
  ref,
  lanes,
  scale,
  now,
  format,
  labels,
  railWidth,
  rail,
  barText,
  barWords,
  openId,
  onOpen,
}: {
  ref?: React.Ref<TimelineHandle>;
  lanes: readonly Lane[];
  scale: TimelineScale;
  now: number;
  format: ScheduleFormat;
  labels: ChartLabels;
  /** In pixels: the names stay in sight while the bars scroll. */
  railWidth: number;
  rail: (lane: Lane) => ReactNode;
  barText: BarWords;
  barWords: BarWords;
  openId: string | null;
  onOpen: (operationId: string) => void;
}) {
  const touch = useMediaQuery("(pointer: coarse)");
  const height = touch ? 46 : 32;
  const scroller = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const ordered = useMemo(() => lanes.map(({ bars }) => bars), [lanes]);
  const first = ordered.find((bars) => bars.length > 0)?.[0]?.id ?? null;
  // One bar is in the tab order; the arrow keys go to the others.
  const tabbable = ordered.some((bars) => bars.some(({ id }) => id === focused))
    ? focused
    : first;
  const nowShown = showsNow(now, scale);
  const nowRef = useRef(now);
  nowRef.current = now;

  const toNow = useCallback(
    (behavior: ScrollBehavior) => {
      const element = scroller.current;
      if (!element) return;
      const at = nowRef.current;
      element.scrollTo({
        left: showsNow(at, scale)
          ? scrollTo(at, scale, element.clientWidth - railWidth)
          : 0,
        behavior,
      });
    },
    [scale, railWidth],
  );
  // A new window starts where now is, or at its first day.
  useLayoutEffect(() => toNow("auto"), [toNow]);
  useImperativeHandle(ref, () => ({ toNow: () => toNow("smooth") }), [toNow]);

  // After the panel closes, the keys go on from the bar it was about.
  useEffect(() => {
    if (openId) setFocused(openId);
  }, [openId]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as HTMLElement).dataset.bar;
    if (!from || event.ctrlKey || event.metaKey || event.altKey) return;
    const to = nextBar(ordered, from, event.key);
    if (!to) {
      // The arrow keys belong to the bars, also at the last one.
      if (event.key.startsWith("Arrow")) event.preventDefault();
      return;
    }
    event.preventDefault();
    setFocused(to);
    const bar = scroller.current?.querySelector<HTMLElement>(
      `[data-bar="${CSS.escape(to)}"]`,
    );
    bar?.focus({ preventScroll: true });
    bar?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys move between the buttons inside
    <div
      ref={scroller}
      className="min-h-0 flex-1 overflow-auto overscroll-x-contain"
      style={
        {
          "--rail": `${railWidth}px`,
          scrollPaddingTop: "3.75rem",
        } as CSSProperties
      }
      data-slot="schedule-timeline"
      onKeyDown={onKeyDown}
    >
      <div
        className="relative flex min-h-full flex-col"
        style={{ width: railWidth + scale.width }}
      >
        <div className="sticky top-0 z-20 flex border-border border-b bg-background">
          <div className="sticky start-0 z-30 flex w-(--rail) shrink-0 items-end border-border border-e bg-background px-3 py-2 text-muted-foreground text-xs">
            {labels.rail}
          </div>
          <Axis
            scale={scale}
            today={dayOf(now, scale.timeZone)}
            format={format}
          />
        </div>
        <Grid scale={scale} />
        <section aria-label={labels.chart} className="contents">
          {lanes.map((lane) => (
            <div
              key={lane.id}
              className="relative flex border-border/70 border-b"
              style={{ minHeight: lane.rows * height + 8 }}
              data-lane={lane.id}
            >
              <div className="sticky start-0 z-10 flex w-(--rail) shrink-0 flex-col justify-center border-border border-e bg-background px-3 py-1">
                {rail(lane)}
              </div>
              <div className="relative shrink-0" style={{ width: scale.width }}>
                <Shading lane={lane} label={labels} />
                {lane.due !== undefined && (
                  <span
                    title={labels.due}
                    className={cn(
                      "absolute inset-y-0 z-[1] border-muted-foreground/70 border-e-2 border-dashed",
                      lane.order?.late && "border-destructive",
                    )}
                    style={{ left: lane.due }}
                  />
                )}
                {lane.bars.map((bar) => (
                  <Bar
                    key={bar.id}
                    bar={bar}
                    height={height}
                    text={barText(bar)}
                    words={barWords(bar)}
                    tabbable={bar.id === tabbable}
                    open={bar.id === openId}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            </div>
          ))}
          {/* The names' column goes on to the bottom, under the last row. */}
          <div aria-hidden className="flex flex-1">
            <div className="sticky start-0 z-10 w-(--rail) border-border border-e bg-background" />
          </div>
        </section>
        {nowShown && (
          <div
            className="pointer-events-none absolute inset-y-0 z-[3]"
            style={{ left: railWidth + Math.round(xOf(now, scale)) }}
            data-slot="schedule-now"
          >
            <span className="absolute inset-y-0 w-px bg-(color:--today)" />
            <span className="sticky top-14 block size-2 -translate-x-[3.5px] rounded-full bg-(color:--today)">
              <span className="sr-only">{labels.now}</span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

const LEGEND = ["waiting", "ready", "in_progress", "paused"] as const;

/** What the colours and the shading mean. */
export function TimelineLegend({
  view,
  labels,
}: {
  view: "centers" | "orders";
  labels: ChartLabels & { late: string; behind: string; closed: string };
}) {
  const { t } = useTranslation();
  const statuses = useOperationStatusLabels();
  const entry = "inline-flex shrink-0 items-center gap-1.5";
  return (
    <ul
      aria-label={t("scheduling:timeline.legend")}
      className="flex shrink-0 gap-x-4 overflow-x-auto border-border/80 border-t bg-card px-3 py-1.5 text-muted-foreground text-xs sm:flex-wrap sm:px-4"
    >
      {LEGEND.map((status) => (
        <li key={status} className={entry} style={TONES[status]}>
          <span
            aria-hidden
            className="relative h-3 w-5 overflow-hidden rounded-[3px] border border-(color:--tone)/45 bg-(color:--tone-tint)"
          >
            <span className="absolute inset-x-0 bottom-0 h-[3px] bg-(color:--tone)" />
          </span>
          {statuses[status]}
        </li>
      ))}
      <li className={entry}>
        <CircleAlert
          aria-hidden
          className="size-3.5 text-destructive-foreground"
        />
        {labels.late}
      </li>
      <li className={entry}>
        <Clock aria-hidden className="size-3.5 text-warning-foreground" />
        {labels.behind}
      </li>
      {view === "centers" ? (
        <>
          <li className={entry}>
            <span
              aria-hidden
              className="h-3 w-5 rounded-[3px] border border-border bg-muted-foreground/8"
            />
            {labels.closed}
          </li>
          <li className={entry}>
            <span
              aria-hidden
              className={cn(
                "h-3 w-5 rounded-[3px] border border-warning/50 [--hatch:color-mix(in_srgb,var(--warning)_35%,transparent)]",
                HATCH,
              )}
            />
            {labels.maintenance}
          </li>
        </>
      ) : (
        <li className={entry}>
          <span
            aria-hidden
            className="h-3 border-muted-foreground/70 border-e-2 border-dashed"
          />
          {labels.due}
        </li>
      )}
    </ul>
  );
}
