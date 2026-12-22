import { describe, expect, it } from "vitest";
import {
  findCallouts,
  type PageBox,
  placeBalloon,
  type TextPiece,
} from "../../../apps/api/src/drawing/callouts";
import { matchRevision } from "../../../apps/api/src/drawing/match";
import { mergeBalloons } from "../../../apps/api/src/drawing/merge";

const PAGE = { width: 1000, height: 700 };
const piece = (
  text: string,
  x: number,
  y: number,
  height = 10,
  angle = 0,
): TextPiece => {
  const length = text.length * height * 0.55;
  return angle % 180 === 0
    ? { text, x, y, width: length, height, angle }
    : { text, x, y, width: height, height: length, angle };
};
const texts = (pieces: TextPiece[]) =>
  findCallouts(pieces, PAGE).callouts.map((found) => found.text);

describe("findCallouts", () => {
  it("joins the pieces of one callout", () => {
    expect(
      texts([
        piece("Ø12", 200, 200),
        piece("±0.05", 220, 200),
        piece("4x", 400, 200),
        piece("M8x1.25-6H", 415, 200),
      ]),
    ).toEqual(["Ø12 ±0.05", "4x M8x1.25-6H"]);
  });

  it("reads a tolerance stacked beside its size", () => {
    const { callouts } = findCallouts(
      [
        piece("25.4", 200, 200),
        piece("+0.1", 224, 194, 6),
        piece("-0", 224, 203, 6),
        piece("30", 200, 300),
        piece("0", 214, 294, 6),
        piece("-0.2", 214, 303, 6),
      ],
      PAGE,
    );
    expect(
      callouts.map(({ dimension }) => [
        dimension?.nominal,
        dimension?.lower,
        dimension?.upper,
      ]),
    ).toEqual([
      [25.4, 25.4, 25.5],
      [30, 29.8, 30],
    ]);
  });

  it("reads text that runs up the sheet", () => {
    const { callouts } = findCallouts(
      [
        // Bottom to top: the size starts below its tolerance.
        { text: "50", x: 100, y: 300, width: 10, height: 11, angle: 270 },
        { text: "±0.2", x: 100, y: 274, width: 10, height: 24, angle: 270 },
      ],
      PAGE,
    );
    expect(callouts).toHaveLength(1);
    expect(callouts[0]?.dimension).toMatchObject({ lower: 49.8, upper: 50.2 });
    expect(callouts[0]?.box.y).toBeCloseTo(274 / 700);
  });

  it("leaves out the border's letters, the title block and references", () => {
    expect(
      texts([
        piece("3", 5, 300),
        piece("SCALE", 800, 650),
        piece("25", 805, 662),
        piece("(80)", 300, 300),
        piece("80", 500, 300),
      ]),
    ).toEqual(["80"]);
  });

  it("takes the listed notes and the general tolerance", () => {
    const reading = findCallouts(
      [
        piece("NOTES:", 100, 500),
        piece("1. DEBURR ALL EDGES", 100, 520),
        piece("2. GENERAL TOLERANCES ISO 2768-mK", 100, 540),
        piece("1. NOT A NOTE OF THE LIST", 700, 100),
        piece("60", 300, 200),
      ],
      PAGE,
    );
    expect(reading.toleranceClass).toBe("m");
    expect(
      reading.callouts.map(({ text, dimension }) => [text, dimension?.lower]),
    ).toEqual([
      ["60", 59.7],
      ["DEBURR ALL EDGES", undefined],
    ]);
  });
});

describe("placeBalloon", () => {
  const box: PageBox = { x: 0.5, y: 0.5, width: 0.06, height: 0.02 };
  it("stands to the left, or on the first free side", () => {
    expect(placeBalloon(box, 1.4, [box], []).x).toBeLessThan(0.5);
    const blocked = { x: 0.44, y: 0.48, width: 0.055, height: 0.06 };
    expect(placeBalloon(box, 1.4, [box, blocked], []).x).toBeGreaterThan(0.56);
  });
  it("stays on the page and off other balloons", () => {
    const corner = { x: 0, y: 0, width: 0.03, height: 0.02 };
    const first = placeBalloon(corner, 1.4, [corner], []);
    const second = placeBalloon(corner, 1.4, [corner], [first]);
    expect(first.x).toBeGreaterThan(0.012);
    expect(second).not.toEqual(first);
  });
});

describe("matchRevision", () => {
  const box = (x: number, y: number): PageBox => ({
    x,
    y,
    width: 0.04,
    height: 0.02,
  });
  const found = (text: string, x: number, y: number, page = 1) => ({
    text,
    box: box(x, y),
    page,
    dimension: null,
    confidence: 1,
  });
  const old = (id: string, text: string, x: number, y: number) => ({
    id,
    text,
    page: 1,
    box: box(x, y),
  });

  it("keeps the number with its text, the nearest first", () => {
    const result = matchRevision(
      [old("a", "Ø8", 0.2, 0.2), old("b", "Ø8", 0.8, 0.8)],
      [found("Ø 8", 0.79, 0.8), found("Ø8", 0.6, 0.2)],
    );
    expect(
      Object.fromEntries(
        result.same.map((entry) => [entry.id, entry.found.box.x]),
      ),
    ).toEqual({ a: 0.6, b: 0.79 });
    expect(result.removed).toEqual([]);
    expect(result.added).toEqual([]);
  });

  it("tells changed, removed and added apart", () => {
    const result = matchRevision(
      [
        old("a", "Ø8", 0.2, 0.2),
        old("b", "25 ±0.1", 0.5, 0.5),
        old("c", "R3", 0.9, 0.1),
      ],
      [
        found("Ø8", 0.2, 0.2),
        found("25 ±0.05", 0.505, 0.5),
        found("M6", 0.1, 0.9),
      ],
    );
    expect(result.same.map((entry) => entry.id)).toEqual(["a"]);
    expect(result.changed.map((entry) => entry.id)).toEqual(["b"]);
    expect(result.removed).toEqual(["c"]);
    expect(result.added.map((entry) => entry.text)).toEqual(["M6"]);
  });

  it("follows a view that moved on the sheet", () => {
    const result = matchRevision(
      [
        old("a", "Ø8", 0.2, 0.2),
        old("b", "Ø9", 0.3, 0.2),
        old("c", "25 ±0.1", 0.25, 0.3),
      ],
      [
        found("Ø8", 0.4, 0.35),
        found("Ø9", 0.5, 0.35),
        found("25 ±0.2", 0.45, 0.45),
      ],
    );
    expect(result.changed.map((entry) => entry.id)).toEqual(["c"]);
  });

  it("does not take the same place on another page", () => {
    const result = matchRevision(
      [old("a", "25", 0.5, 0.5)],
      [found("26", 0.5, 0.5, 2)],
    );
    expect(result.removed).toEqual(["a"]);
    expect(result.added).toHaveLength(1);
  });
});

describe("mergeBalloons", () => {
  const balloon = (text: string, x = 0.1) => ({
    text,
    quantity: 1,
    boxes: [{ page: 1, x, y: 0.1, width: 0.02, height: 0.02 }],
    nominal: null as number | null,
    lowerLimit: null as number | null,
    upperLimit: null as number | null,
    unit: null as string | null,
    note: null as string | null,
  });

  it("reads the parts of one callout together", () => {
    const merged = mergeBalloons(
      { ...balloon("Ø12"), nominal: 12, unit: "mm" },
      [balloon("±0.05", 0.13)],
      {},
    );
    expect(merged).toMatchObject({
      text: "Ø12 ±0.05",
      nominal: 12,
      lowerLimit: 11.95,
      upperLimit: 12.05,
    });
    expect(merged.boxes).toHaveLength(2);
  });

  it("keeps typed limits, and one of two equal sizes", () => {
    const merged = mergeBalloons(
      { ...balloon("R3"), nominal: 3, lowerLimit: 2.9, upperLimit: 3.1 },
      [
        {
          ...balloon("R 3", 0.5),
          nominal: 3,
          lowerLimit: 2,
          upperLimit: 4,
          note: "Both ends",
        },
      ],
      {},
    );
    expect(merged).toMatchObject({
      text: "R3",
      lowerLimit: 2.9,
      upperLimit: 3.1,
      note: "Both ends",
    });
  });
});
