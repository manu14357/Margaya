import { describe, expect, it } from "vitest";
import {
  clampBox,
  elementValue,
  fillPlaceholders,
  guides,
  moveBox,
  nearestSnap,
  newElement,
  resizeBox,
  snapToGrid,
} from "./label-geometry";

const label = { widthMm: 100, heightMm: 50 };

describe("label designer geometry", () => {
  it("snaps to the millimetre grid", () => {
    expect(snapToGrid(12.4)).toBe(12);
    expect(snapToGrid(12.6)).toBe(13);
  });

  it("finds the nearest guide within reach", () => {
    expect(nearestSnap([49.2], [0, 50, 100])).toEqual({
      offset: expect.closeTo(0.8, 5),
      line: 50,
    });
    expect(nearestSnap([45], [0, 50, 100])).toBeNull();
  });

  it("offers the label's edges and centre and the other elements' edges", () => {
    const lines = guides(label, [{ x: 10, y: 5, w: 20, h: 10 }]);
    expect(lines.xs).toEqual(expect.arrayContaining([0, 50, 100, 10, 20, 30]));
    expect(lines.ys).toEqual(expect.arrayContaining([0, 25, 50, 5, 10, 15]));
  });

  it("snaps a dragged element's edge to another element", () => {
    const moved = moveBox({ x: 40, y: 30, w: 10, h: 5 }, -9.3, 0, label, [
      { x: 10, y: 5, w: 20, h: 10 },
    ]);
    // Its left edge lands on the other element's right edge (30).
    expect(moved.box.x).toBe(30);
    expect(moved.guideX).toBe(30);
  });

  it("keeps a dragged element on the label", () => {
    const moved = moveBox({ x: 90, y: 40, w: 20, h: 20 }, 50, 50, label, []);
    expect(moved.box.x + moved.box.w).toBeLessThanOrEqual(100);
    expect(moved.box.y + moved.box.h).toBeLessThanOrEqual(50);
    expect(clampBox({ x: -5, y: -5, w: 10, h: 10 }, label)).toEqual({
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
  });

  it("moves freely with snapping off", () => {
    const moved = moveBox(
      { x: 10, y: 10, w: 5, h: 5 },
      0.33,
      0.33,
      label,
      [],
      false,
    );
    expect(moved.box.x).toBe(10.3);
    expect(moved.guideX).toBeNull();
  });

  it("resizes from the corner within the label", () => {
    const box = resizeBox({ x: 80, y: 40, w: 10, h: 5 }, 30, 30, label);
    expect(box.w).toBe(20);
    expect(box.h).toBe(10);
    // Never smaller than 2 mm.
    expect(resizeBox({ x: 0, y: 0, w: 10, h: 10 }, -20, -20, label).w).toBe(2);
  });

  it("fills placeholders like the printed label", () => {
    const data = { number: "P-1", unit: "pcs" };
    expect(fillPlaceholders("{number} / {unit} / {nope}", data)).toBe(
      "P-1 / pcs / ",
    );
    expect(
      elementValue(
        { id: "q", type: "qr", x: 0, y: 0, w: 1, h: 1, field: "number" },
        data,
      ),
    ).toBe("P-1");
  });

  it("adds elements with unique ids, inside the label", () => {
    const first = newElement("barcode", label, [], "number");
    const second = newElement("barcode", label, [first], "number");
    expect(first.id).not.toBe(second.id);
    expect(first.field).toBe("number");
    expect(first.x + first.w).toBeLessThanOrEqual(100);
    const small = newElement("barcode", { widthMm: 20, heightMm: 10 }, [], "n");
    expect(small.w).toBeLessThanOrEqual(20);
    expect(small.h).toBeLessThanOrEqual(10);
  });
});
