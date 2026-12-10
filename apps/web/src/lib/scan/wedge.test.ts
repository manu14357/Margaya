import { describe, expect, it } from "vitest";
import { createWedgeDetector, isEditableTarget } from "./wedge";

function feedAll(
  detector: ReturnType<typeof createWedgeDetector>,
  keys: string[],
  gapMs: number,
) {
  let at = 1000;
  let result: string | null = null;
  for (const key of keys) {
    result = detector.feed(key, at);
    at += gapMs;
  }
  return result;
}

describe("wedge detector", () => {
  it("returns a fast burst ended by Enter", () => {
    const detector = createWedgeDetector();
    expect(feedAll(detector, [..."QI-0042", "Enter"], 5)).toBe("QI-0042");
  });

  it("ignores a person typing", () => {
    const detector = createWedgeDetector();
    expect(feedAll(detector, [..."QI-0042", "Enter"], 150)).toBeNull();
  });

  it("skips Shift without breaking the code", () => {
    const detector = createWedgeDetector();
    expect(
      feedAll(detector, ["Shift", "Q", "Shift", "I", "-", "1", "Tab"], 5),
    ).toBe("QI-1");
  });

  it("drops codes shorter than the minimum or longer than the maximum", () => {
    expect(feedAll(createWedgeDetector(), ["A", "B", "Enter"], 5)).toBeNull();
    expect(
      feedAll(createWedgeDetector({ maxLength: 4 }), [..."ABCDEF", "Enter"], 5),
    ).toBeNull();
  });

  it("starts over after a pause", () => {
    const detector = createWedgeDetector();
    detector.feed("x", 0);
    expect(feedAll(detector, [..."GA-0001", "Enter"], 5)).toBe("GA-0001");
  });

  it("knows fields keep their own keys", () => {
    expect(isEditableTarget(document.createElement("input"))).toBe(true);
    expect(isEditableTarget(document.createElement("textarea"))).toBe(true);
    expect(isEditableTarget(document.createElement("div"))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
