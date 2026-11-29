import { describe, expect, it } from "vitest";
import { readableOn } from "./overlay";

// A collaborator's name tag on the board: the text colour that reads best.

describe("readableOn", () => {
  it("writes dark on mid-tone tints, where white was under 3:1", () => {
    expect(readableOn("#f97316")).toBe("#111111"); // orange
    expect(readableOn("#3b82f6")).toBe("#111111"); // blue
    expect(readableOn("#f59e0b")).toBe("#111111"); // amber
  });

  it("keeps white on deep tints", () => {
    expect(readableOn("#1e3a8a")).toBe("#ffffff");
    expect(readableOn("#7c3aed")).toBe("#ffffff");
  });

  it("falls back to white for colours it can't read", () => {
    expect(readableOn("tomato")).toBe("#ffffff");
  });
});
