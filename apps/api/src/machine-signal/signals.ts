import type { MachineState } from "../database/schema";
import {
  CLOCK_SKEW_MS,
  type MachineSourceProblem,
  SIGNAL_WINDOW_MS,
} from "./types";

// What a batch of signals does to a machine's state. Pure: the caller holds
// the source's lock and writes the outcome.

export type Signal = {
  id: string;
  state: MachineState;
  /** When it happened by the sender's clock; null: when it arrived. */
  at: Date | null;
  note?: string | null;
};

export type TimedSignal = Omit<Signal, "at"> & { at: Date };

/**
 * Gives every signal a time and refuses the ones whose time can't be right:
 * a clock that runs ahead, or a signal so late that a repeat of it would no
 * longer be recognised. Repeats inside the batch drop out.
 */
export function timeSignals(signals: readonly Signal[], now: Date) {
  const timed: TimedSignal[] = [];
  const refused: { id: string; reason: MachineSourceProblem }[] = [];
  const seen = new Set<string>();
  let repeated = 0;
  for (const { at, ...signal } of signals) {
    if (seen.has(signal.id)) {
      repeated += 1;
      continue;
    }
    seen.add(signal.id);
    const ahead = at ? at.getTime() - now.getTime() : 0;
    if (ahead > CLOCK_SKEW_MS) {
      refused.push({ id: signal.id, reason: "clock_ahead" });
    } else if (ahead < -SIGNAL_WINDOW_MS) {
      refused.push({ id: signal.id, reason: "too_old" });
    } else {
      timed.push({ ...signal, at: at && ahead < 0 ? at : now });
    }
  }
  return { timed, refused, repeated };
}

export type Stretch = {
  state: MachineState;
  startedAt: Date;
  note: string | null;
};

/**
 * Applies signals in the order they happened. One from before `floor` (the
 * last signal heard, or the start of the open stretch) comes too late:
 * history that is written stays as it is.
 */
export function applySignals(
  current: { state: MachineState | null; floor: Date },
  signals: readonly TimedSignal[],
) {
  let { state } = current;
  let floor = current.floor.getTime();
  let accepted = 0;
  let late = 0;
  let lastSignalAt: Date | null = null;
  const stretches: Stretch[] = [];
  const ordered = [...signals].sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const signal of ordered) {
    if (signal.at.getTime() < floor) {
      late += 1;
      continue;
    }
    accepted += 1;
    floor = signal.at.getTime();
    lastSignalAt = signal.at;
    if (signal.state === state) continue;
    state = signal.state;
    stretches.push({
      state,
      startedAt: signal.at,
      note: signal.note?.trim() || null,
    });
  }
  return { state, stretches, lastSignalAt, accepted, late };
}
