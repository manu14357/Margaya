import {
  addDays,
  startOfDay,
  startOfWeek,
  type WeekStart,
  wallClock,
} from "./zoned";

// Where things sit on the schedule's timeline. Pure: instants in
// milliseconds go in, pixels come out, and "now" is always given.

export const TIMELINE_ZOOMS = ["day", "week", "month"] as const;
export type TimelineZoom = (typeof TIMELINE_ZOOMS)[number];

export const isTimelineZoom = (value: unknown): value is TimelineZoom =>
  TIMELINE_ZOOMS.some((zoom) => zoom === value);

/** Pixels of a day, days in one window, and how far "next" moves. */
const SCALES: Record<
  TimelineZoom,
  { dayPx: number; days: number; step: number }
> = {
  day: { dayPx: 1152, days: 5, step: 5 },
  week: { dayPx: 140, days: 28, step: 14 },
  month: { dayPx: 36, days: 91, step: 28 },
};

export type TimelineDay = {
  day: string;
  start: number;
  end: number;
  left: number;
  width: number;
};

export type TimelineScale = {
  zoom: TimelineZoom;
  timeZone: string;
  from: number;
  to: number;
  /** The whole track's width. */
  width: number;
  days: TimelineDay[];
  previous: string;
  next: string;
};

/**
 * The window that starts at `day`: the day itself, or the start of its week
 * where columns are weeks. Days are placed by their real length, so a clock
 * change makes one column a little narrower or wider and nothing drifts.
 */
export function timelineScale(
  day: string,
  zoom: TimelineZoom,
  timeZone: string,
  weekStartsOn: WeekStart,
): TimelineScale {
  const { dayPx, days: count, step } = SCALES[zoom];
  const first = zoom === "day" ? day : startOfWeek(day, weekStartsOn);
  const names = Array.from({ length: count + 1 }, (_, i) => addDays(first, i));
  const starts = names.map((name) => startOfDay(name, timeZone));
  const from = starts[0] ?? 0;
  const to = starts[count] ?? from;
  const perMs = dayPx / 86_400_000;
  return {
    zoom,
    timeZone,
    from,
    to,
    width: (to - from) * perMs,
    days: names.slice(0, count).map((name, i) => {
      const start = starts[i] ?? from;
      const end = starts[i + 1] ?? to;
      return {
        day: name,
        start,
        end,
        left: (start - from) * perMs,
        width: (end - start) * perMs,
      };
    }),
    previous: addDays(first, -step),
    next: addDays(first, step),
  };
}

const perMs = (scale: TimelineScale) =>
  scale.to > scale.from ? scale.width / (scale.to - scale.from) : 0;

/** Where an instant sits, kept inside the track. */
export const xOf = (instant: number, scale: TimelineScale) =>
  (Math.min(Math.max(instant, scale.from), scale.to) - scale.from) *
  perMs(scale);

export type Span = { start: number; end: number };
export type Placed = { left: number; width: number };

/** A span cut to the window; null when none of it shows. */
export function place(span: Span, scale: TimelineScale): Placed | null {
  if (span.end <= scale.from || span.start >= scale.to) return null;
  const left = xOf(span.start, scale);
  return { left, width: xOf(span.end, scale) - left };
}

/** Sorted, and joined where they touch or overlap. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last && span.start <= last.end) {
      last.end = Math.max(last.end, span.end);
    } else if (span.end > span.start) {
      merged.push({ ...span });
    }
  }
  return merged;
}

/**
 * The time no window covers. With days of a few pixels only whole closed
 * days are worth showing: shading every night would be a grey fence.
 */
export function closedSpans(
  windows: readonly Span[],
  scale: TimelineScale,
): Span[] {
  const open = mergeSpans(windows);
  if (scale.zoom === "month") {
    return mergeSpans(
      scale.days
        .filter(
          ({ start, end }) =>
            !open.some((window) => window.start < end && window.end > start),
        )
        .map(({ start, end }) => ({ start, end })),
    );
  }
  const closed: Span[] = [];
  let at = scale.from;
  for (const window of open) {
    if (window.end <= scale.from || window.start >= scale.to) continue;
    if (window.start > at) closed.push({ start: at, end: window.start });
    at = Math.max(at, window.end);
  }
  if (at < scale.to) closed.push({ start: at, end: scale.to });
  return closed;
}

export type HourTick = { instant: number; hour: number; left: number };

/** Every second hour of the day view; none where a day is too narrow. */
export function hourTicks(scale: TimelineScale): HourTick[] {
  if (scale.zoom !== "day") return [];
  const ticks: HourTick[] = [];
  for (const { start, end } of scale.days) {
    for (let at = start; at < end; at += 3_600_000) {
      const { hour, minute } = wallClock(at, scale.timeZone);
      if (hour % 2 === 0 && minute === 0) {
        ticks.push({ instant: at, hour, left: xOf(at, scale) });
      }
    }
  }
  return ticks;
}

/**
 * Puts bars in as few rows as they need: each in the first row that is free.
 * `minimum` is the time the smallest readable bar takes, so short bars next
 * to each other don't cover one another.
 */
export function stack(
  spans: readonly Span[],
  minimum = 0,
): { rows: number; row: number[] } {
  const order = spans
    .map((_, index) => index)
    .sort((a, b) => {
      const one = spans[a] as Span;
      const other = spans[b] as Span;
      return one.start - other.start || one.end - other.end || a - b;
    });
  const free: number[] = [];
  const row: number[] = spans.map(() => 0);
  for (const index of order) {
    const { start, end } = spans[index] as Span;
    let at = free.findIndex((until) => until <= start);
    if (at < 0) at = free.length;
    free[at] = Math.max(end, start + minimum);
    row[index] = at;
  }
  return { rows: Math.max(1, free.length), row };
}

/** How long `pixels` of the track are. */
export const timeOf = (pixels: number, scale: TimelineScale) =>
  perMs(scale) > 0 ? pixels / perMs(scale) : 0;

/** Where to scroll so `instant` shows with a little of what came before. */
export function scrollTo(
  instant: number,
  scale: TimelineScale,
  visible: number,
): number {
  const before = Math.min(visible / 4, 220);
  return Math.max(
    0,
    Math.min(xOf(instant, scale) - before, scale.width - visible),
  );
}

/** The first day to show so that `day` is in the window already shown. */
export function windowFor(
  wanted: string | undefined,
  today: string,
  zoom: TimelineZoom,
): string {
  if (wanted) return wanted;
  // A week back where there is room for it: what just ran explains today.
  return zoom === "day" ? today : addDays(today, zoom === "week" ? 0 : -7);
}

export const showsNow = (now: number, scale: TimelineScale) =>
  now >= scale.from && now < scale.to;

type LaneBar = { id: string } & Span;

/**
 * The bar the arrow keys go to: along the lane, or the one nearest in time
 * in the next lane that has any.
 */
export function nextBar(
  lanes: readonly (readonly LaneBar[])[],
  from: string,
  key: string,
): string | null {
  const laneAt = lanes.findIndex((lane) => lane.some(({ id }) => id === from));
  const lane = [...(lanes[laneAt] ?? [])].sort((a, b) => a.start - b.start);
  const at = lane.findIndex(({ id }) => id === from);
  const here = lane[at];
  if (!here) return null;
  switch (key) {
    case "ArrowRight":
      return lane[at + 1]?.id ?? null;
    case "ArrowLeft":
      return lane[at - 1]?.id ?? null;
    case "Home":
      return lane[0]?.id ?? null;
    case "End":
      return lane.at(-1)?.id ?? null;
    case "ArrowDown":
    case "ArrowUp": {
      const step = key === "ArrowDown" ? 1 : -1;
      for (let i = laneAt + step; i >= 0 && i < lanes.length; i += step) {
        const other = lanes[i] ?? [];
        const apart = (bar: Span) =>
          Math.max(0, bar.start - here.end, here.start - bar.end);
        const [nearest] = [...other].sort(
          (a, b) => apart(a) - apart(b) || a.start - b.start,
        );
        if (nearest) return nearest.id;
      }
      return null;
    }
    default:
      return null;
  }
}
