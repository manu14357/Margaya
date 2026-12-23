import { describe, expect, it } from "vitest";
import type { Balloon, SheetCallout } from "@/fetchers/quality/drawing";
import { backAsBefore, balloonAt, calloutAt } from "./use-balloon-editor";

const callout = (
  text: string,
  x: number,
  y: number,
  page = 1,
): SheetCallout => ({
  page,
  text,
  confidence: 1,
  box: { x, y, width: 0.06, height: 0.02 },
  dimension: {
    text,
    feature: "diameter",
    kind: "number",
    quantity: 1,
    nominal: 12,
    lowerLimit: 11.95,
    upperLimit: 12.05,
    unit: "mm",
    tolerance: "stated",
    confidence: 1,
  },
});

const balloon = (over: Partial<Balloon>): Balloon =>
  ({
    id: "b",
    state: "kept",
    change: null,
    previous: null,
    ...over,
  }) as Balloon;

describe("placing a balloon", () => {
  const callouts = [callout("Ø12 ±0.05", 0.3, 0.3), callout("R3", 0.3, 0.3, 2)];

  it("finds the callout under or right beside a tap, on its own page", () => {
    expect(calloutAt(callouts, 1, { x: 0.32, y: 0.31 })?.text).toBe(
      "Ø12 ±0.05",
    );
    expect(calloutAt(callouts, 1, { x: 0.38, y: 0.31 })?.text).toBe(
      "Ø12 ±0.05",
    );
    expect(calloutAt(callouts, 1, { x: 0.6, y: 0.6 })).toBeNull();
    expect(calloutAt(callouts, 2, { x: 0.32, y: 0.31 })?.text).toBe("R3");
  });

  it("takes the callout's sizes and stands beside its text", () => {
    const body = balloonAt(callouts, 1, { x: 0.32, y: 0.31 });
    expect(body).toMatchObject({
      text: "Ø12 ±0.05",
      lowerLimit: 11.95,
      boxes: [{ page: 1, x: 0.3, y: 0.3 }],
    });
    // Left of the text, not on it.
    expect(body.place?.x).toBeLessThan(0.3);
    expect(body.place?.y).toBeCloseTo(0.31);
  });

  it("is an empty balloon where there is no text", () => {
    expect(balloonAt(callouts, 1, { x: 0.8, y: 0.8 })).toEqual({
      place: { page: 1, x: 0.8, y: 0.8 },
    });
  });
});

describe("undoing a removal", () => {
  it("reopens all, then settles each as it was", () => {
    const decided = backAsBefore([
      balloon({ id: "hand", state: "kept" }),
      balloon({ id: "open", state: "proposed", change: "added" }),
      balloon({ id: "gone", state: "kept", change: "removed" }),
      balloon({
        id: "old",
        state: "kept",
        change: "changed",
        previous: { restored: true } as Balloon["previous"],
      }),
    ]);
    expect(decided).toEqual({
      reopen: ["hand", "open", "gone", "old"],
      accept: ["hand"],
      reject: ["gone", "old"],
    });
  });
});
