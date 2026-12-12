import { describe, expect, it } from "vitest";
import {
  applySignals,
  type Signal,
  timeSignals,
} from "../../../apps/api/src/machine-signal/signals";

const NOW = new Date("2026-03-04T12:00:00Z");
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const signal = (
  id: string,
  state: Signal["state"],
  minutes: number | null,
): Signal => ({ id, state, at: minutes === null ? null : at(minutes) });

describe("timeSignals", () => {
  it("dates a signal without a time, and one a little ahead, now", () => {
    const { timed, refused } = timeSignals(
      [
        signal("a", "running", null),
        signal("b", "idle", 1.5),
        signal("c", "idle", -3),
      ],
      NOW,
    );
    expect(refused).toEqual([]);
    expect(timed.map((one) => one.at)).toEqual([NOW, NOW, at(-3)]);
  });

  it("refuses a clock that runs ahead and a signal from days ago", () => {
    const { timed, refused } = timeSignals(
      [
        signal("ahead", "running", 3),
        signal("old", "running", -3 * 24 * 60 - 1),
        signal("edge", "running", -3 * 24 * 60),
      ],
      NOW,
    );
    expect(refused).toEqual([
      { id: "ahead", reason: "clock_ahead" },
      { id: "old", reason: "too_old" },
    ]);
    expect(timed.map(({ id }) => id)).toEqual(["edge"]);
  });

  it("counts an id once within a batch", () => {
    const { timed, repeated } = timeSignals(
      [signal("a", "running", -2), signal("a", "down", -1)],
      NOW,
    );
    expect(timed).toHaveLength(1);
    expect(timed[0]?.state).toBe("running");
    expect(repeated).toBe(1);
  });
});

describe("applySignals", () => {
  const timed = (id: string, state: Signal["state"], minutes: number) => ({
    id,
    state,
    at: at(minutes),
  });

  it("starts a stretch only when the state changes", () => {
    const result = applySignals({ state: "running", floor: at(-60) }, [
      timed("a", "running", -50),
      timed("b", "idle", -40),
      timed("c", "idle", -30),
      timed("d", "running", -20),
    ]);
    expect(result.stretches).toEqual([
      { state: "idle", startedAt: at(-40), note: null },
      { state: "running", startedAt: at(-20), note: null },
    ]);
    expect(result).toMatchObject({
      state: "running",
      accepted: 4,
      late: 0,
      lastSignalAt: at(-20),
    });
  });

  it("puts a batch in order, whatever order it came in", () => {
    const result = applySignals({ state: null, floor: at(-60) }, [
      timed("later", "down", -10),
      timed("first", "running", -30),
    ]);
    expect(result.stretches.map(({ state }) => state)).toEqual([
      "running",
      "down",
    ]);
  });

  it("never rewrites what is written: a late signal counts as late", () => {
    const result = applySignals({ state: "down", floor: at(-10) }, [
      timed("late", "running", -11),
    ]);
    expect(result).toEqual({
      state: "down",
      stretches: [],
      lastSignalAt: null,
      accepted: 0,
      late: 1,
    });
  });

  it("keeps the note of a change, without its edges", () => {
    const result = applySignals({ state: "running", floor: at(-60) }, [
      { ...timed("a", "down", -5), note: "  E-42  " },
      { ...timed("b", "idle", -4), note: "   " },
    ]);
    expect(result.stretches.map(({ note }) => note)).toEqual(["E-42", null]);
  });
});
