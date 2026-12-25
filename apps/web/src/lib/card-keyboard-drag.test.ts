import { describe, expect, it } from "vitest";
import { nextCardPlace } from "./card-keyboard-drag";

const box = (left: number, top: number, width = 280, height = 80) => ({
  left,
  top,
  width,
  height,
});
// Three columns: two cards, three cards, none.
const a1 = box(10, 40);
const a2 = box(10, 130);
const b1 = box(320, 40);
const b2 = box(320, 130);
const b3 = box(320, 220, 280, 120);
const columns = [0, 310, 620].map((left) => box(left, 0, 300, 700));
const all = [a1, a2, b1, b2, b3, ...columns];
const topLeft = ({ left, top }: { left: number; top: number }) => ({
  x: left,
  y: top,
});

describe("nextCardPlace", () => {
  it("steps through the cards of a column", () => {
    expect(nextCardPlace("ArrowDown", a1, all)).toEqual(topLeft(a2));
    expect(nextCardPlace("ArrowUp", a2, all)).toEqual(topLeft(a1));
    expect(nextCardPlace("ArrowUp", a1, all)).toBeUndefined();
    expect(nextCardPlace("ArrowDown", a2, all)).toBeUndefined();
  });

  it("goes to the card beside it, or into an empty column", () => {
    expect(nextCardPlace("ArrowRight", a2, all)).toEqual(topLeft(b2));
    expect(nextCardPlace("ArrowLeft", b1, all)).toEqual(topLeft(a1));
    expect(nextCardPlace("ArrowRight", b1, all)).toEqual({ x: 630, y: 310 });
    expect(nextCardPlace("ArrowLeft", a1, all)).toBeUndefined();
  });

  it("lands in an empty group of a list", () => {
    const row = box(0, 30, 900, 32);
    const group = box(0, 0, 900, 70);
    const empty = box(0, 80, 900, 40);
    expect(nextCardPlace("ArrowDown", row, [row, group, empty])).toEqual({
      x: 0,
      y: 84,
    });
    expect(nextCardPlace("ArrowRight", row, [row, group, empty])).toBe(
      undefined,
    );
  });
});
