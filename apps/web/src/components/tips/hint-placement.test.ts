import { describe, expect, it } from "vitest";
import {
  around,
  MARKER,
  placeCard,
  placeMarkers,
  type Rect,
} from "./hint-placement";

const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };
const card = { width: 320, height: 150 };
const rect = (
  left: number,
  top: number,
  width: number,
  height: number,
): Rect => ({ left, top, width, height });

const overlap = (a: Rect, b: Rect) =>
  a.left < b.left + b.width &&
  b.left < a.left + a.width &&
  a.top < b.top + b.height &&
  b.top < a.top + a.height;

describe("placeMarkers", () => {
  it("hangs from the lower edge of a button, leaving its label free", () => {
    const button = rect(1340, 12, 84, 24);
    const [marker] = placeMarkers([button], desktop);
    expect(marker?.left).toBe(1340 + 42 - MARKER / 2);
    expect(marker?.top).toBeGreaterThan(button.top + button.height / 2);
  });

  it("sits on the upper edge of a control at the foot of the screen", () => {
    const bar = rect(0, 790, 390, 54);
    const [marker] = placeMarkers([bar], phone);
    expect((marker?.top ?? 0) + MARKER).toBeLessThan(bar.top + 10);
  });

  it("marks the start corner of a large area, on the right in RTL", () => {
    const area = rect(300, 200, 800, 400);
    expect(placeMarkers([area], desktop)[0]).toEqual({ left: 288, top: 188 });
    expect(placeMarkers([area], desktop, true)[0]?.left).toBe(1088);
  });

  it("waits in the margin before a wide row, off its first word", () => {
    const row = rect(312, 48, 1128, 40);
    const [marker] = placeMarkers([row], desktop);
    expect((marker?.left ?? 0) + MARKER).toBeLessThan(row.left + 12);
    expect(marker?.top).toBe(56);
    const mirrored = rect(0, 48, 1128, 40);
    expect(placeMarkers([mirrored], desktop, true)[0]?.left).toBeGreaterThan(
      1128 - 12,
    );
  });

  it("marks the main menu on its inner side, not over the workspace", () => {
    const [marker] = placeMarkers([rect(0, 0, 64, 900)], desktop);
    expect(marker?.left).toBe(52);
  });

  it("keeps markers apart and on the screen", () => {
    const same = rect(1400, 10, 30, 30);
    const spots = placeMarkers([same, same, same], desktop);
    for (const [i, a] of spots.entries()) {
      if (!a) throw new Error("not placed");
      expect(a.left).toBeGreaterThanOrEqual(0);
      expect(a.left + MARKER).toBeLessThanOrEqual(desktop.width);
      for (const b of spots.slice(i + 1)) {
        if (!b) throw new Error("not placed");
        expect(
          Math.abs(a.left - b.left) >= MARKER ||
            Math.abs(a.top - b.top) >= MARKER,
        ).toBe(true);
      }
    }
  });

  it("leaves out a control that is scrolled away", () => {
    expect(placeMarkers([null], desktop)).toEqual([null]);
  });
});

describe("placeCard", () => {
  const at = (control: Rect, more = {}) => {
    const [marker] = placeMarkers([control], desktop);
    const target = around(control, marker);
    const spot = placeCard({
      target,
      marker,
      viewport: desktop,
      card,
      ...more,
    });
    return { spot, target };
  };
  const box = (spot: { left: number; top: number }) => ({ ...spot, ...card });

  it.each([
    ["a button in the top bar", rect(1340, 12, 84, 24), "bottom"],
    ["a row at the foot", rect(400, 800, 300, 40), "top"],
    ["the rail", rect(0, 0, 64, 900), "end"],
    ["a panel on the right", rect(1000, 0, 440, 900), "start"],
  ])("puts it beside %s, never over it", (_name, control, side) => {
    const { spot, target } = at(control);
    if (spot.mode !== "float") throw new Error(spot.mode);
    expect(spot.side).toBe(side);
    expect(overlap(box(spot), target)).toBe(false);
    expect(spot.left).toBeGreaterThanOrEqual(8);
    expect(spot.left + card.width).toBeLessThanOrEqual(1432);
  });

  it("parks in the corner when the control fills the screen", () => {
    expect(at(rect(0, 0, 1440, 900)).spot.mode).toBe("dock");
  });

  it("opens under a module's intro instead of over it", () => {
    const keepClear = rect(328, 100, 1090, 130);
    const { spot } = at(rect(330, 50, 60, 36), { keepClear });
    if (spot.mode !== "float") throw new Error(spot.mode);
    expect(overlap(box(spot), keepClear)).toBe(false);
  });

  it("is a sheet on phones, on the edge away from the control", () => {
    const edge = (control: Rect) =>
      placeCard({ target: control, marker: null, viewport: phone, card });
    expect(edge(rect(300, 10, 40, 30))).toEqual({
      mode: "sheet",
      edge: "bottom",
    });
    expect(edge(rect(0, 790, 390, 54))).toEqual({ mode: "sheet", edge: "top" });
  });
});
