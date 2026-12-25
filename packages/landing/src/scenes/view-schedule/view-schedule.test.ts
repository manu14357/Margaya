import { describe, expect, it } from "vitest";
import { finalStateOf } from "../../demo";
import {
  DOWN,
  initialScheduleState,
  type Job,
  NOW,
  scheduleReducer,
} from "./state";
import { createScheduleViewScene } from "./view-schedule-scene";

/** Jobs on one work center never overlap, and none runs on the weekend. */
function expectPossible(jobs: readonly Job[]) {
  for (const job of jobs) {
    expect(job.start, job.id).toBeLessThan(job.end);
    expect(job.end <= 3 || job.start >= 5, `${job.id} on a weekend`).toBe(true);
    for (const other of jobs) {
      if (other === job || other.center !== job.center) continue;
      expect(
        other.end <= job.start || other.start >= job.end,
        `${job.id} overlaps ${other.id}`,
      ).toBe(true);
    }
  }
  // Each order's operations follow each other.
  const steps = ["cut", "drill", "weld", "mill", "paint", "pack"];
  for (const job of jobs) {
    for (const next of jobs) {
      if (next.order !== job.order) continue;
      if (steps.indexOf(next.kind) <= steps.indexOf(job.kind)) continue;
      expect(next.start, `${next.id} after ${job.id}`).toBeGreaterThanOrEqual(
        job.end,
      );
    }
  }
}

describe("schedule view scene", () => {
  it("starts and ends with a plan the work centers can keep", () => {
    expectPossible(initialScheduleState.jobs);
    expectPossible(finalStateOf(createScheduleViewScene()).jobs);
  });

  it("leaves the stopped machine free until it is back", () => {
    const { jobs, down, replanned } = finalStateOf(createScheduleViewScene());
    expect(down && replanned).toBe(true);
    for (const job of jobs.filter((one) => one.center === DOWN.center)) {
      expect(job.start).toBeGreaterThanOrEqual(DOWN.end);
    }
  });

  it("does not move work that is going on", () => {
    const before = initialScheduleState.jobs.filter((job) => job.start < NOW);
    const after = finalStateOf(createScheduleViewScene()).jobs;
    expect(before.length).toBeGreaterThan(0);
    for (const job of before) expect(after).toContainEqual(job);
  });

  it("plans again only after something changed", () => {
    expect(scheduleReducer(initialScheduleState, { type: "replan" })).toBe(
      initialScheduleState,
    );
    const stopped = scheduleReducer(initialScheduleState, { type: "down" });
    expect(stopped.jobs).toBe(initialScheduleState.jobs);
  });
});
