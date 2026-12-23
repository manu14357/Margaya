import type { Span } from "./engine";

// How much work an operation still is. Pure.

export type WorkDone = {
  setupMinutes: number;
  /** For one piece. */
  runMinutes: number;
  /** Pieces still to make; 0 once every one is accounted for. */
  piecesLeft: number;
  /** A piece was reported, good or not. */
  hasPieces: boolean;
  /** When pieces were reported last. */
  lastReportAt: number | null;
  /** Time spent on it; open timers end "now". */
  time: readonly (Span & { setup: boolean })[];
};

const MINUTE = 60_000;

/** Two people side by side make the same hour only once. */
function covered(spans: readonly Span[]): number {
  let sum = 0;
  let until = Number.NEGATIVE_INFINITY;
  for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
    sum += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
  }
  return sum;
}

/**
 * What is left in ms: the setup until the work itself began, and the time of
 * the pieces that are missing. Work since the last report counts towards
 * them, but as long as pieces are missing there is at least one to make: a
 * plan that says "done any minute" for days helps no one.
 */
export function remainingWork(done: WorkDone): {
  setup: number;
  run: number;
} {
  const working = done.time.filter((span) => !span.setup);
  const began = done.hasPieces || working.length > 0;
  const setup = began
    ? 0
    : Math.max(0, done.setupMinutes * MINUTE - covered(done.time));
  const piece = done.runMinutes * MINUTE;
  const all = piece * Math.max(0, done.piecesLeft);
  const since = done.lastReportAt ?? Number.NEGATIVE_INFINITY;
  const worked = covered(
    working.flatMap(({ start, end }) =>
      end > since ? [{ start: Math.max(start, since), end }] : [],
    ),
  );
  const run = Math.max(all - worked, piece * Math.min(1, done.piecesLeft), 0);
  return { setup: Math.round(setup), run: Math.round(run) };
}
