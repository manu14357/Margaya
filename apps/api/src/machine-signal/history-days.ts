import type { MachineState } from "../database/schema";
import {
  localDateString,
  startOfLocalDayUtc,
  startOfNextLocalDayUtc,
} from "../utils/zoned-date";
import type { LoggedStretch } from "./runs";

// A machine's log as bars, one per day where it stands, and what they add up
// to. Pure: history.ts reads the rows.

/** A bar is drawn in steps; a shorter stretch shows in the totals only. */
const STEP_MS = 5 * 60_000;

export type Segment = {
  state: MachineState;
  from: Date;
  to: Date;
};

type StateMs = Record<MachineState, number>;
const none = (): StateMs => ({ running: 0, idle: 0, down: 0, offline: 0 });

export type HistoryDay = {
  date: string;
  startsAt: Date;
  endsAt: Date;
  segments: Segment[];
  minutes: StateMs;
};

const inMinutes = (ms: StateMs): StateMs => ({
  running: Math.round(ms.running / 60_000),
  idle: Math.round(ms.idle / 60_000),
  down: Math.round(ms.down / 60_000),
  offline: Math.round(ms.offline / 60_000),
});

/** The last `count` days up to today, oldest first. */
export function lastDays(count: number, timezone: string, now: Date) {
  const days: { date: string; start: Date; end: Date }[] = [];
  let end = startOfNextLocalDayUtc(localDateString(now, timezone), timezone);
  while (days.length < count) {
    // An hour before midnight is always inside the day, whatever the clocks.
    const date = localDateString(new Date(end.getTime() - 3_600_000), timezone);
    const start = startOfLocalDayUtc(date, timezone);
    days.unshift({ date, start, end });
    end = start;
  }
  return days;
}

/** One state per step: the one that took the most of it. */
function segmentsOf(
  pieces: readonly { state: MachineState; from: number; to: number }[],
  start: number,
  until: number,
): Segment[] {
  const segments: Segment[] = [];
  let first = 0;
  for (let from = start; from < until; from += STEP_MS) {
    const to = Math.min(from + STEP_MS, until);
    while ((pieces[first]?.to ?? Number.POSITIVE_INFINITY) <= from) first += 1;
    const share = none();
    for (let index = first; index < pieces.length; index += 1) {
      const piece = pieces[index];
      if (!piece || piece.from >= to) break;
      share[piece.state] += Math.min(piece.to, to) - Math.max(piece.from, from);
    }
    const [most] = (Object.entries(share) as [MachineState, number][])
      .filter(([, ms]) => ms > 0)
      .sort((a, b) => b[1] - a[1]);
    if (!most) continue;
    const last = segments.at(-1);
    if (last?.state === most[0] && last.to.getTime() === from) {
      last.to = new Date(to);
    } else {
      segments.push({
        state: most[0],
        from: new Date(from),
        to: new Date(to),
      });
    }
  }
  return segments;
}

/**
 * Splits stretches (oldest first) over days. Time before the first one, or
 * while the machine was turned off, belongs to no state.
 */
export function historyDays(
  stretches: readonly Omit<LoggedStretch, "id">[],
  days: readonly { date: string; start: Date; end: Date }[],
  now: Date,
): HistoryDay[] {
  return days.map(({ date, start, end }) => {
    const until = Math.min(end.getTime(), now.getTime());
    const pieces = stretches.flatMap(({ state, startedAt, endedAt }) => {
      const from = Math.max(startedAt.getTime(), start.getTime());
      const to = Math.min(endedAt?.getTime() ?? until, until);
      return to > from ? [{ state, from, to }] : [];
    });
    const total = none();
    for (const { state, from, to } of pieces) total[state] += to - from;
    return {
      date,
      startsAt: start,
      endsAt: end,
      segments: segmentsOf(pieces, start.getTime(), until),
      minutes: inMinutes(total),
    };
  });
}

/** What the days add up to, and the stops among them. */
export function summarize(
  stretches: readonly Omit<LoggedStretch, "id">[],
  period: { from: Date; to: Date },
) {
  const total = none();
  let stops = 0;
  let longest = 0;
  for (const { state, startedAt, endedAt } of stretches) {
    const from = Math.max(startedAt.getTime(), period.from.getTime());
    const to = Math.min(
      endedAt?.getTime() ?? period.to.getTime(),
      period.to.getTime(),
    );
    if (to <= from) continue;
    total[state] += to - from;
    if (state !== "down") continue;
    stops += 1;
    longest = Math.max(longest, to - from);
  }
  const heard = total.running + total.idle + total.down;
  return {
    minutes: inMinutes(total),
    stops,
    longestStopMinutes: Math.round(longest / 60_000),
    // Of the time the machine was heard; silence says nothing about it.
    runningPercent: heard
      ? Math.round((total.running / heard) * 1000) / 10
      : null,
  };
}
