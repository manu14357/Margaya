import type {
  MachineState,
  WorkOrderOperationStatus,
} from "../database/schema";
import { MIN_RUN_MS, RUN_GAP_MS } from "./types";

// Who gets a machine's running time. Pure: settle.ts reads the rows, asks
// here and writes the answer.

export type LoggedStretch = {
  id: string;
  state: MachineState;
  startedAt: Date;
  endedAt: Date | null;
};

/** Running without a real break. `to` is null while it runs. */
export type Run = {
  stateLogId: string;
  from: Date;
  to: Date | null;
  /** It stands still, but so briefly that it may go on as the same run. */
  pending: boolean;
};

/**
 * The runs in a machine's log, oldest first. A short idle gap (a part is
 * changed) does not end a run; a fault or silence does.
 */
export function runsOf(stretches: readonly LoggedStretch[], now: Date): Run[] {
  const runs: Run[] = [];
  let mayGoOn = false;
  for (const stretch of stretches) {
    const last = runs.at(-1);
    if (stretch.state !== "running") {
      // A stretch of no length says nothing.
      if (stretch.endedAt?.getTime() === stretch.startedAt.getTime()) continue;
      mayGoOn &&= stretch.state === "idle";
      if (last && !stretch.endedAt && mayGoOn) {
        last.pending = now.getTime() - (last.to?.getTime() ?? 0) < RUN_GAP_MS;
      }
      continue;
    }
    if (
      last?.to &&
      mayGoOn &&
      stretch.startedAt.getTime() - last.to.getTime() < RUN_GAP_MS
    ) {
      last.to = stretch.endedAt;
    } else {
      runs.push({
        stateLogId: stretch.id,
        from: stretch.startedAt,
        to: stretch.endedAt,
        pending: false,
      });
    }
    mayGoOn = true;
  }
  return runs;
}

export type Span = { from: Date; to: Date | null };

/** The parts of a run that no machine time covers yet, from `after` on. */
export function uncovered(
  run: Span,
  entries: readonly Span[],
  after: Date | null,
): Span[] {
  const end = run.to?.getTime() ?? Number.POSITIVE_INFINITY;
  let from = Math.max(run.from.getTime(), after?.getTime() ?? 0);
  const gaps: Span[] = [];
  const push = (to: number) => {
    if (to <= from) return;
    gaps.push({
      from: new Date(from),
      to: to === Number.POSITIVE_INFINITY ? null : new Date(to),
    });
  };
  const ordered = [...entries].sort(
    (a, b) => a.from.getTime() - b.from.getTime(),
  );
  for (const entry of ordered) {
    push(Math.min(entry.from.getTime(), end));
    from = Math.max(from, entry.to?.getTime() ?? Number.POSITIVE_INFINITY);
  }
  push(end);
  return gaps;
}

export type LoadedCandidate = {
  id: string;
  status: WorkOrderOperationStatus;
  startedAt: Date | null;
  /** Its running timers: when the first and the latest began. */
  openSince: Date | null;
  lastStart: Date | null;
  /** The last work there was the machine's, so nobody took the job off. */
  machineWasLast: boolean;
};

/**
 * The operation the machine works on, and since when. Someone works at it
 * (the latest to start wins), or it is the one the machine last ran for and
 * nobody stopped, or it is the only one under way. Otherwise nobody knows.
 */
export function loadedOperation(
  candidates: readonly LoadedCandidate[],
  lastLoadedId: string | null,
): { id: string; since: Date | null } | null {
  const started = (candidate: LoadedCandidate) =>
    candidate.lastStart?.getTime() ?? 0;
  const [worked] = candidates
    .filter(({ openSince }) => openSince !== null)
    .sort((a, b) => started(b) - started(a));
  if (worked) {
    return {
      id: worked.id,
      since: worked.id === lastLoadedId ? null : worked.openSince,
    };
  }
  const kept = candidates.find(
    ({ id, machineWasLast }) => id === lastLoadedId && machineWasLast,
  );
  if (kept) return { id: kept.id, since: null };
  const underWay = candidates.filter(({ status }) => status === "in_progress");
  const [only] = underWay;
  return only && underWay.length === 1
    ? { id: only.id, since: only.startedAt }
    : null;
}

export type Verdict =
  | { kind: "give"; from: Date; to: Date | null }
  | { kind: "review"; from: Date; to: Date };

/**
 * What to do with a gap: the part since the operation was loaded is its
 * time, the part before goes to a person. Blips are dropped. A gap that is
 * still open waits while nothing is loaded.
 */
export function verdicts(
  gap: Span,
  loaded: { since: Date | null } | null,
): Verdict[] {
  const worth = (from: number, to: number) => to - from >= MIN_RUN_MS;
  const from = gap.from.getTime();
  const to = gap.to?.getTime() ?? Number.POSITIVE_INFINITY;
  const since = loaded
    ? Math.max(from, loaded.since?.getTime() ?? from)
    : Number.POSITIVE_INFINITY;
  const out: Verdict[] = [];
  const unclaimedTo = Math.min(since, to);
  if (Number.isFinite(unclaimedTo) && worth(from, unclaimedTo)) {
    out.push({ kind: "review", from: gap.from, to: new Date(unclaimedTo) });
  }
  if (since < to && worth(since, to)) {
    out.push({ kind: "give", from: new Date(since), to: gap.to });
  }
  return out;
}
