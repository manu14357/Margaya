import { expect, it } from "vitest";
import { loadOf, TOP } from "./capacity";

const load = (
  availableMinutes: number,
  bookedMinutes: number,
  staffedMinutes: number | null = null,
) => loadOf({ availableMinutes, bookedMinutes, staffedMinutes });

it("says how full a week is", () => {
  expect(load(2400, 1200)).toMatchObject({
    share: 0.5,
    over: false,
    booked: 0.5,
    beyond: 0,
    staffed: null,
  });
  expect(load(2400, 1200, 1800).staffed).toBe(0.75);
});

it("marks what doesn't fit, and not a rounding minute", () => {
  expect(load(2400, 2403).over).toBe(false);
  const over = load(2400, 2880);
  expect(over.over).toBe(true);
  expect(over.booked).toBe(1);
  expect(over.beyond).toBeCloseTo(0.2);
  expect(load(2400, 24_000).beyond).toBe(TOP - 1);
});

it("handles a closed week with and without work", () => {
  expect(load(0, 0)).toMatchObject({ share: null, over: false, beyond: 0 });
  expect(load(0, 60)).toMatchObject({ share: null, over: true });
});
