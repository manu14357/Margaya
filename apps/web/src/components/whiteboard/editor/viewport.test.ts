import { describe, expect, it } from "vitest";
import {
  fitRect,
  keepInView,
  readableFit,
  toScreen,
  wheelZoomFactor,
} from "./viewport";

describe("wheelZoomFactor", () => {
  it("zooms one comfortable step per mouse wheel notch", () => {
    // A notch is 100 pixels in Chromium and 3 lines in Firefox.
    for (const factor of [wheelZoomFactor(-100, 0), wheelZoomFactor(-3, 1)]) {
      expect(factor).toBeGreaterThan(1.1);
      expect(factor).toBeLessThan(1.3);
    }
    expect(wheelZoomFactor(100, 0) * wheelZoomFactor(-100, 0)).toBeCloseTo(1);
  });

  it("follows small trackpad pinch deltas smoothly", () => {
    const step = wheelZoomFactor(-3, 0);
    expect(step).toBeGreaterThan(1);
    expect(step).toBeLessThan(1.05);
    // Twice the delta is twice the change on the log scale: no jumps.
    expect(Math.log(wheelZoomFactor(-6, 0))).toBeCloseTo(2 * Math.log(step));
  });
});

describe("fitRect", () => {
  it("keeps fitted content clear of the floating toolbar and zoom bar", () => {
    // A tall board in a short canvas: height decides the zoom.
    const box = { x: 100, y: 50, width: 300, height: 1000 };
    const viewport = fitRect(box, 1100, 760);
    const top = toScreen(viewport, box.x, box.y);
    const bottom = toScreen(viewport, box.x, box.y + box.height);
    expect(top.y).toBeGreaterThanOrEqual(56);
    expect(760 - bottom.y).toBeGreaterThanOrEqual(56);
  });

  it("never zooms in past 100% for a small board", () => {
    const viewport = fitRect({ x: 0, y: 0, width: 50, height: 50 }, 800, 600);
    expect(viewport.zoom).toBe(1);
  });
});

describe("readableFit", () => {
  const spread = { x: 0, y: 0, width: 4000, height: 3000 };
  const items = [
    { x: 0, y: 0, width: 200, height: 200 },
    { x: 1900, y: 1300, width: 300, height: 200 },
    { x: 3800, y: 2800, width: 200, height: 200 },
  ];

  it("shows everything on a wide screen, however small", () => {
    const viewport = readableFit(spread, items, 1440, 900);
    expect(viewport.zoom).toBeLessThan(0.3);
  });

  it("opens a spread-out board readable on a phone, on the middle item", () => {
    const viewport = readableFit(spread, items, 390, 700);
    expect(viewport.zoom).toBe(0.75);
    const middle = toScreen(viewport, 2050, 1400);
    expect(middle.x).toBeCloseTo(195);
    expect(middle.y).toBeCloseTo(350);
  });

  it("opens readable on a tablet too", () => {
    expect(readableFit(spread, items, 820, 1000).zoom).toBe(0.75);
  });

  it("still fits a board that is readable whole", () => {
    const small = { x: 0, y: 0, width: 200, height: 150 };
    const viewport = readableFit(small, [small], 390, 700);
    expect(viewport.zoom).toBe(1);
  });
});

describe("keepInView", () => {
  const phone = { x: 0, y: 0, width: 390, height: 600 };
  const margin = { x: 12, y: 64 };

  it("moves a note tapped near an edge fully onto the screen", () => {
    const note = { x: -85, y: 500, width: 320, height: 120 };
    expect(keepInView(note, phone, margin)).toEqual({ x: 12, y: 416 });
    const right = { x: 200, y: 100, width: 320, height: 120 };
    expect(keepInView(right, phone, margin).x).toBe(58);
  });

  it("leaves an item that is already inside where it was", () => {
    const shape = { x: 100, y: 200, width: 100, height: 100 };
    expect(keepInView(shape, phone, margin)).toEqual({ x: 100, y: 200 });
  });

  it("leaves an item bigger than the screen centred on the click", () => {
    const frame = { x: -440, y: -60, width: 1280, height: 720 };
    expect(keepInView(frame, phone, margin)).toEqual({ x: -440, y: -60 });
  });
});
