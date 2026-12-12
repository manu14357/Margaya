import { describe, expect, it } from "vitest";
import {
  historyDays,
  lastDays,
  summarize,
} from "../../../apps/api/src/machine-signal/history-days";
import type { LoggedStretch } from "../../../apps/api/src/machine-signal/runs";

const d = (iso: string) => new Date(iso);
const stretch = (
  state: LoggedStretch["state"],
  from: string,
  to: string | null,
) => ({ state, startedAt: d(from), endedAt: to ? d(to) : null });

describe("lastDays", () => {
  it("follows the clocks of the place", () => {
    // Berlin's clocks went forward on 29 March 2026: 23 hours.
    const days = lastDays(3, "Europe/Berlin", d("2026-03-30T10:00:00Z"));
    expect(days.map(({ date }) => date)).toEqual([
      "2026-03-28",
      "2026-03-29",
      "2026-03-30",
    ]);
    const hours = days.map(
      ({ start, end }) => (end.getTime() - start.getTime()) / 3_600_000,
    );
    expect(hours).toEqual([24, 23, 24]);
    expect(days[0]?.start).toEqual(d("2026-03-27T23:00:00Z"));
  });

  it("has 25 hours when they go back", () => {
    const [day] = lastDays(1, "Europe/Berlin", d("2026-10-25T12:00:00Z"));
    expect(day).toEqual({
      date: "2026-10-25",
      start: d("2026-10-24T22:00:00Z"),
      end: d("2026-10-25T23:00:00Z"),
    });
  });
});

describe("historyDays", () => {
  const now = d("2026-03-02T12:00:00Z");
  const days = lastDays(2, "UTC", now);

  it("splits a stretch at midnight and stops at now", () => {
    const [first, second] = historyDays(
      [
        stretch("running", "2026-03-01T20:00:00Z", "2026-03-02T06:00:00Z"),
        stretch("idle", "2026-03-02T06:00:00Z", null),
      ],
      days,
      now,
    );
    expect(first?.minutes).toEqual({
      running: 240,
      idle: 0,
      down: 0,
      offline: 0,
    });
    expect(first?.segments).toEqual([
      {
        state: "running",
        from: d("2026-03-01T20:00:00Z"),
        to: d("2026-03-02T00:00:00Z"),
      },
    ]);
    expect(second?.minutes).toMatchObject({ running: 360, idle: 360 });
    expect(second?.segments.at(-1)?.to).toEqual(now);
  });

  it("draws five-minute steps but counts every minute", () => {
    const [, today] = historyDays(
      [
        stretch("running", "2026-03-02T08:00:00Z", "2026-03-02T08:02:00Z"),
        stretch("down", "2026-03-02T08:02:00Z", "2026-03-02T08:03:00Z"),
        stretch("running", "2026-03-02T08:03:00Z", "2026-03-02T08:10:00Z"),
      ],
      days,
      now,
    );
    expect(today?.minutes).toMatchObject({ running: 9, down: 1 });
    expect(today?.segments).toEqual([
      {
        state: "running",
        from: d("2026-03-02T08:00:00Z"),
        to: d("2026-03-02T08:10:00Z"),
      },
    ]);
  });

  it("leaves time nobody heard of empty", () => {
    const [first] = historyDays(
      [
        stretch("running", "2026-03-01T01:00:00Z", "2026-03-01T02:00:00Z"),
        stretch("running", "2026-03-01T04:00:00Z", "2026-03-01T05:00:00Z"),
      ],
      days,
      now,
    );
    expect(first?.segments).toHaveLength(2);
  });
});

describe("summarize", () => {
  const period = {
    from: d("2026-03-01T00:00:00Z"),
    to: d("2026-03-02T00:00:00Z"),
  };

  it("counts the stops and how much of the heard time it ran", () => {
    expect(
      summarize(
        [
          stretch("down", "2026-02-28T22:00:00Z", "2026-03-01T01:00:00Z"),
          stretch("running", "2026-03-01T01:00:00Z", "2026-03-01T04:00:00Z"),
          stretch("offline", "2026-03-01T04:00:00Z", "2026-03-01T20:00:00Z"),
          stretch("down", "2026-03-01T20:00:00Z", null),
        ],
        period,
      ),
    ).toEqual({
      minutes: { running: 180, idle: 0, down: 300, offline: 960 },
      stops: 2,
      longestStopMinutes: 240,
      runningPercent: 37.5,
    });
  });

  it("says nothing about a machine nobody heard", () => {
    expect(summarize([], period)).toEqual({
      minutes: { running: 0, idle: 0, down: 0, offline: 0 },
      stops: 0,
      longestStopMinutes: 0,
      runningPercent: null,
    });
  });
});
