import { describe, expect, it } from "vitest";
import {
  type LoadedCandidate,
  type LoggedStretch,
  loadedOperation,
  runsOf,
  uncovered,
  verdicts,
} from "../../../apps/api/src/machine-signal/runs";

const BASE = new Date("2026-03-04T12:00:00Z").getTime();
const at = (minutes: number) => new Date(BASE + minutes * 60_000);
let next = 0;
const stretch = (
  state: LoggedStretch["state"],
  from: number,
  to: number | null,
): LoggedStretch => ({
  id: `s${next++}`,
  state,
  startedAt: at(from),
  endedAt: to === null ? null : at(to),
});
const spans = (runs: ReturnType<typeof runsOf>) =>
  runs.map(({ from, to, pending }) => ({ from, to, pending }));

describe("runsOf", () => {
  it("keeps a run together over a short idle gap", () => {
    const runs = runsOf(
      [
        stretch("running", 0, 10),
        stretch("idle", 10, 13),
        stretch("running", 13, 20),
        stretch("idle", 20, 30),
        stretch("running", 30, null),
      ],
      at(40),
    );
    expect(spans(runs)).toEqual([
      { from: at(0), to: at(20), pending: false },
      { from: at(30), to: null, pending: false },
    ]);
  });

  it("ends a run at a fault and at silence, however short", () => {
    for (const state of ["down", "offline"] as const) {
      const runs = runsOf(
        [
          stretch("running", 0, 10),
          stretch(state, 10, 11),
          stretch("running", 11, null),
        ],
        at(20),
      );
      expect(runs).toHaveLength(2);
    }
  });

  it("waits a little before it calls an idle machine's run over", () => {
    const log = [stretch("running", 0, 10), stretch("idle", 10, null)];
    expect(runsOf(log, at(12))[0]?.pending).toBe(true);
    expect(runsOf(log, at(16))[0]?.pending).toBe(false);
  });

  it("does not wait when the machine is down or offline", () => {
    const log = [stretch("running", 0, 10), stretch("down", 10, null)];
    expect(runsOf(log, at(11))[0]?.pending).toBe(false);
  });
});

describe("uncovered", () => {
  const run = { from: at(0), to: at(60) };

  it("leaves what no entry covers", () => {
    expect(
      uncovered(
        run,
        [
          { from: at(40), to: at(50) },
          { from: at(-10), to: at(20) },
        ],
        null,
      ),
    ).toEqual([
      { from: at(20), to: at(40) },
      { from: at(50), to: at(60) },
    ]);
  });

  it("starts where the last look ended", () => {
    expect(uncovered(run, [], at(45))).toEqual([{ from: at(45), to: at(60) }]);
    expect(uncovered(run, [], at(60))).toEqual([]);
  });

  it("leaves nothing after a timer that still runs", () => {
    expect(uncovered(run, [{ from: at(30), to: null }], null)).toEqual([
      { from: at(0), to: at(30) },
    ]);
  });

  it("stays open while the machine runs", () => {
    expect(uncovered({ from: at(0), to: null }, [], null)).toEqual([
      { from: at(0), to: null },
    ]);
  });
});

describe("loadedOperation", () => {
  const candidate = (
    id: string,
    more: Partial<LoadedCandidate> = {},
  ): LoadedCandidate => ({
    id,
    status: "in_progress",
    startedAt: at(0),
    openSince: null,
    lastStart: null,
    machineWasLast: false,
    ...more,
  });

  it("is the one someone works at; the latest to start wins", () => {
    expect(
      loadedOperation(
        [
          candidate("a", { openSince: at(1), lastStart: at(1) }),
          candidate("b", { openSince: at(2), lastStart: at(5) }),
          candidate("c"),
        ],
        "c",
      ),
    ).toEqual({ id: "b", since: at(2) });
  });

  it("is the one it last ran for, unless someone worked there after", () => {
    const both = [
      candidate("a", { status: "paused", machineWasLast: true }),
      candidate("b", { status: "paused" }),
    ];
    expect(loadedOperation(both, "a")).toEqual({ id: "a", since: null });
    expect(
      loadedOperation(
        both.map((one) => ({ ...one, machineWasLast: false })),
        "a",
      ),
    ).toBeNull();
  });

  it("is the only one under way, and nobody's when there are two", () => {
    expect(loadedOperation([candidate("a")], null)).toEqual({
      id: "a",
      since: at(0),
    });
    expect(loadedOperation([candidate("a"), candidate("b")], null)).toBeNull();
    expect(
      loadedOperation([candidate("a", { status: "paused" })], null),
    ).toBeNull();
  });
});

describe("verdicts", () => {
  it("gives the time since it was loaded, and asks about the time before", () => {
    expect(verdicts({ from: at(0), to: at(60) }, { since: at(20) })).toEqual([
      { kind: "review", from: at(0), to: at(20) },
      { kind: "give", from: at(20), to: at(60) },
    ]);
  });

  it("drops blips", () => {
    expect(verdicts({ from: at(0), to: at(0.5) }, null)).toEqual([]);
    expect(verdicts({ from: at(0), to: at(10) }, { since: at(0.5) })).toEqual([
      { kind: "give", from: at(0.5), to: at(10) },
    ]);
  });

  it("waits while the machine runs and nothing is loaded", () => {
    expect(verdicts({ from: at(0), to: null }, null)).toEqual([]);
    expect(verdicts({ from: at(0), to: null }, { since: null })).toEqual([
      { kind: "give", from: at(0), to: null },
    ]);
  });
});
