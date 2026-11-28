import { describe, expect, it } from "vitest";
import { rowGripTop } from "./table-handles";

describe("rowGripTop", () => {
  it("centres a row's grip when the block handle is clear of it", () => {
    expect(rowGripTop({ start: 100, size: 40 }, 90)).toBe(112);
  });

  it("moves the first row's grip below the block handle, with room", () => {
    // Handle ends at 114: the centred grip (112) would touch it.
    const top = rowGripTop({ start: 100, size: 41 }, 114);
    expect(top).toBe(118);
    expect(top + 16).toBeLessThanOrEqual(141);
  });

  it("keeps the grip inside a short row", () => {
    expect(rowGripTop({ start: 100, size: 30 }, 112)).toBe(114);
  });

  it("leaves rows below the handle alone", () => {
    expect(rowGripTop({ start: 141, size: 40 }, 114)).toBe(153);
  });
});
