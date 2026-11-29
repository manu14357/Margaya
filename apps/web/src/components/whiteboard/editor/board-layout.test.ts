import { describe, expect, it } from "vitest";
import { isCompactBoard } from "./board-layout";

describe("isCompactBoard", () => {
  it("folds the dock on a phone, whatever the pointer", () => {
    expect(isCompactBoard(390, false)).toBe(true);
    expect(isCompactBoard(390, true)).toBe(true);
  });

  it("keeps the full dock on a narrow window with a mouse", () => {
    expect(isCompactBoard(760, false)).toBe(false);
  });

  it("folds it on a tablet, where 44px buttons would run off the screen", () => {
    // An 820px tablet in portrait leaves the board about 756px.
    expect(isCompactBoard(756, true)).toBe(true);
    expect(isCompactBoard(1116, true)).toBe(false);
  });

  it("waits for a measured width", () => {
    expect(isCompactBoard(0, true)).toBe(false);
  });
});
