import { describe, expect, it } from "vitest";
import { placeTowards } from "./board-column";

const rect = (id: string, left: number, top: number) => ({
  id,
  left,
  top,
  width: 100,
  height: 100,
});
const cells = [
  rect("a1", 0, 0),
  rect("b1", 110, 0),
  rect("c1", 220, 0),
  rect("a2", 0, 110),
  rect("b2", 110, 110),
];
const [a1, b1, , , b2] = cells as [
  ReturnType<typeof rect>,
  ReturnType<typeof rect>,
  ReturnType<typeof rect>,
  ReturnType<typeof rect>,
  ReturnType<typeof rect>,
];

describe("where an arrow key moves a card", () => {
  it("goes to the next place that way, straight on", () => {
    expect(placeTowards("ArrowRight", a1, cells)?.id).toBe("b1");
    expect(placeTowards("ArrowDown", b1, cells)?.id).toBe("b2");
    expect(placeTowards("ArrowLeft", b2, cells)?.id).toBe("a2");
    expect(placeTowards("ArrowUp", b2, cells)?.id).toBe("b1");
  });

  it("stays at the edge, and ignores other keys", () => {
    expect(placeTowards("ArrowLeft", a1, cells)).toBeNull();
    expect(placeTowards("ArrowUp", a1, cells)).toBeNull();
    expect(placeTowards("Enter", a1, cells)).toBeNull();
  });
});
