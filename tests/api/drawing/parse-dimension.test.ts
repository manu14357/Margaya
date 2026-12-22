import { describe, expect, it } from "vitest";
import {
  type ParseOptions,
  parseDimension,
} from "../../../apps/api/src/drawing/parse-dimension";
import {
  fitDeviation,
  generalTolerance,
  toleranceClassIn,
} from "../../../apps/api/src/drawing/tolerances";

const read = (text: string, options?: ParseOptions) => {
  const found = parseDimension(text, options);
  return found
    ? [found.feature, found.nominal, found.lower, found.upper, found.unit]
    : null;
};

describe("parseDimension", () => {
  it.each([
    ["Ø12 ±0.05", ["diameter", 12, 11.95, 12.05, "mm"]],
    ["%%c12 %%p0.05", ["diameter", 12, 11.95, 12.05, "mm"]],
    ["⌀ 12,5 ± 0,1", ["diameter", 12.5, 12.4, 12.6, "mm"]],
    ["25.4 +0.1/-0", ["linear", 25.4, 25.4, 25.5, "mm"]],
    ["25.4 +0.1 -0.05", ["linear", 25.4, 25.35, 25.5, "mm"]],
    ["40 -0.1/-0.3", ["linear", 40, 39.7, 39.9, "mm"]],
    ["25 +0.2/+0.1", ["linear", 25, 25.1, 25.2, "mm"]],
    ["25 (+0.021 0)", ["linear", 25, 25, 25.021, "mm"]],
    ["30 +0.2", ["linear", 30, 30, 30.2, "mm"]],
    ["10.0 - 10.2", ["linear", null, 10, 10.2, "mm"]],
    ["10.2/10.0", ["linear", null, 10, 10.2, "mm"]],
    ["R3", ["radius", 3, null, null, "mm"]],
    ["SR 10 ±0.2", ["radius", 10, 9.8, 10.2, "mm"]],
    ["R0.5 MAX", ["radius", null, null, 0.5, "mm"]],
    ["45° ±0.5°", ["angle", 45, 44.5, 45.5, "°"]],
    ["30° ±15'", ["angle", 30, 29.75, 30.25, "°"]],
    ["30°30' ±1°", ["angle", 30.5, 29.5, 31.5, "°"]],
    ["Ra 1.6", ["roughness", null, null, 1.6, "μm"]],
    ["Rz6.3", ["roughness", null, null, 6.3, "μm"]],
    ["Ra 0.8 min", ["roughness", null, 0.8, null, "μm"]],
    ["⏥ 0.05", ["geometric", null, 0, 0.05, "mm"]],
    ["⌖ Ø0.1 A B C", ["geometric", null, 0, 0.1, "mm"]],
    ["Perpendicularity 0.02 A", ["geometric", null, 0, 0.02, "mm"]],
    ["2x45°", ["chamfer", 2, null, null, "mm"]],
    ["1 ±0.2 x 45°", ["chamfer", 1, 0.8, 1.2, "mm"]],
    ["Ø8 ±0.1 THRU", ["diameter", 8, 7.9, 8.1, "mm"]],
    [".250 ±.005", ["linear", 0.25, 0.245, 0.255, "mm"]],
    ['Ø.250" ±.005"', ["diameter", 0.25, 0.245, 0.255, "in"]],
    ['1 1/4"', ["linear", 1.25, null, null, "in"]],
  ])("reads %s", (text, expected) => {
    expect(read(text)).toEqual(expected);
  });

  it.each([
    "M8x1.25-6H",
    "M8 x 1.25 - 6g",
    "M10",
    "M6-6H THRU",
    "1/4-20 UNC-2B",
    "#10-32 UNF",
    ".250-28 UNF-2A",
    'G 1/2"',
    "Tr 40x7",
  ])("reads the thread %s as a check with a gauge", (text) => {
    expect(parseDimension(text)).toMatchObject({
      feature: "thread",
      kind: "pass_fail",
      lower: null,
      upper: null,
    });
  });

  it("keeps a thread's size", () => {
    expect(parseDimension("M8x1.25-6H")).toMatchObject({
      nominal: 8,
      quantity: 1,
    });
  });

  it.each([
    ["4x Ø8 ±0.1", 4, "diameter", 8],
    ["4 x Ø8", 4, "diameter", 8],
    ["2x M6", 2, "thread", 6],
    ["6X R2", 6, "radius", 2],
    ["Ø5 (3x)", 3, "diameter", 5],
    ["3X 45°", 3, "angle", 45],
  ])("counts the places of %s", (text, quantity, feature, nominal) => {
    expect(parseDimension(text)).toMatchObject({ quantity, feature, nominal });
  });

  // "3x 45°" is a 3 mm chamfer on an ISO sheet and three angles on others:
  // it is read as the chamfer, and marked for a person to look at.
  it("is unsure about a chamfer written like a count", () => {
    const found = parseDimension("3x 45°");
    expect(found).toMatchObject({ feature: "chamfer", nominal: 3 });
    expect(found?.confidence).toBeLessThan(0.7);
  });

  it.each([
    ["12 H7", [12, 12, 12.018]],
    ["Ø12H7", [12, 12, 12.018]],
    ["25 g6", [25, 24.98, 24.993]],
    ["Ø40 h9", [40, 39.938, 40]],
    ["20 k6", [20, 20.002, 20.015]],
    ["30 P7", [30, 29.965, 29.986]],
    ["10 js8", [10, 9.989, 10.011]],
    // Limits written out win over the table.
    ["12 H7 (+0.02/0)", [12, 12, 12.02]],
  ])("reads the fit %s", (text, [nominal, lower, upper]) => {
    expect(parseDimension(text)).toMatchObject({
      nominal,
      lower,
      upper,
      tolerance: "fit",
    });
  });

  it("gives no limits to the two parts of one fit", () => {
    const found = parseDimension("Ø12 H7/g6");
    expect(found).toMatchObject({ nominal: 12, lower: null, upper: null });
    expect(found?.confidence).toBeLessThan(0.7);
  });

  it("uses the drawing's class only for a size without a tolerance", () => {
    const options = { toleranceClass: "m" } as const;
    expect(read("25", options)).toEqual(["linear", 25, 24.8, 25.2, "mm"]);
    expect(read("R3", options)).toEqual(["radius", 3, 2.8, 3.2, "mm"]);
    expect(read("25 ±0.01", options)).toEqual([
      "linear",
      25,
      24.99,
      25.01,
      "mm",
    ]);
    expect(read("45°", options)).toEqual(["angle", 45, null, null, "°"]);
    expect(read('1"', options)).toEqual(["linear", 1, null, null, "in"]);
  });

  it("marks a size in brackets as reference", () => {
    expect(parseDimension("(25.4)")).toMatchObject({
      reference: true,
      nominal: 25.4,
    });
    expect(parseDimension("25.4 REF")).toMatchObject({ reference: true });
  });

  it.each([
    "",
    "BRACKET",
    "Rev B",
    "2026-12-21",
    "1:2",
    "DIN 933",
    "Part 4711-22",
    "10 x 20",
    "A3",
    "Sheet 1 of 2",
    "S235JR",
    "10 12 14",
  ])("reads nothing in %s", (text) => {
    expect(parseDimension(text)).toBeNull();
  });
});

describe("tolerance tables", () => {
  it("answers nothing outside the tables", () => {
    expect(fitDeviation(600, "H7")).toBeNull();
    expect(fitDeviation(12, "H2")).toBeNull();
    expect(fitDeviation(12, "Q7")).toBeNull();
    expect(generalTolerance(0.3, "m", "linear")).toBeNull();
    expect(generalTolerance(2, "v", "linear")).toBeNull();
  });

  it("takes a size on a limit into the smaller range", () => {
    expect(fitDeviation(30, "H7")).toEqual({ lower: 0, upper: 0.021 });
    expect(fitDeviation(30.5, "H7")).toEqual({ lower: 0, upper: 0.025 });
  });

  it.each([
    ["General tolerances ISO 2768-mK", "m"],
    ["DIN ISO 2768 - f", "f"],
    ["ISO 2768-1 c", "c"],
    ["ISO 2768", null],
    ["ISO 9001", null],
  ])("finds the class in %s", (text, expected) => {
    expect(toleranceClassIn(text)).toBe(expected);
  });
});
