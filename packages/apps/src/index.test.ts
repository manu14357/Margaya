import { describe, expect, it } from "vitest";
import {
  APP_DEFINITIONS,
  APP_KEYS,
  addDecimal,
  availableApps,
  compareDecimal,
  conversionPath,
  convertQuantity,
  decimalEquals,
  decimalPlaces,
  divideDecimal,
  enabledDependents,
  fitsQuantityColumn,
  isAppKey,
  isDecimalString,
  missingRequirements,
  multiplyDecimal,
  roundDecimal,
  STANDARD_UNITS,
  splitDecimal,
  unitCodeKey,
} from "./index";

describe("app registry", () => {
  it("keys every definition by its own key", () => {
    for (const key of APP_KEYS) expect(APP_DEFINITIONS[key].key).toBe(key);
  });

  it("only requires apps that exist, and never itself", () => {
    for (const key of APP_KEYS) {
      for (const required of APP_DEFINITIONS[key].requires) {
        expect(isAppKey(required)).toBe(true);
        expect(required).not.toBe(key);
      }
    }
  });

  it("has no dependency cycles", () => {
    const visit = (key: (typeof APP_KEYS)[number], trail: string[]): void => {
      expect(trail).not.toContain(key);
      for (const required of APP_DEFINITIONS[key].requires)
        visit(required, [...trail, key]);
    };
    for (const key of APP_KEYS) visit(key, []);
  });

  it("never makes an available app require an unavailable one", () => {
    for (const app of availableApps()) {
      for (const required of app.requires)
        expect(APP_DEFINITIONS[required].available).toBe(true);
    }
  });

  it("uses unique paths", () => {
    const paths = APP_KEYS.map((key) => APP_DEFINITIONS[key].path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("only shows an app for another permission when it also names one to read it", () => {
    for (const key of APP_KEYS) {
      const { readPermission, alsoShownFor } = APP_DEFINITIONS[key];
      if (!alsoShownFor) continue;
      expect(readPermission).toBeDefined();
      expect(alsoShownFor).not.toContainEqual(readPermission);
    }
    expect(APP_DEFINITIONS.inventory.alsoShownFor).toEqual([
      { resource: "stock", action: "count" },
      { resource: "stock", action: "move" },
    ]);
  });

  it("hides production and lots from people who can't read them", () => {
    expect(APP_DEFINITIONS.production.readPermission).toEqual({
      resource: "work_order",
      action: "read",
    });
    expect(APP_DEFINITIONS.lots.readPermission).toEqual({
      resource: "lot",
      action: "read",
    });
  });

  it("lists what to switch on first and what to switch off first", () => {
    expect(missingRequirements("inventory", [])).toEqual(["items"]);
    expect(missingRequirements("inventory", ["items"])).toEqual([]);
    expect(
      enabledDependents("items", ["items", "inventory", "quality"]),
    ).toEqual(["inventory"]);
    expect(enabledDependents("quality", ["quality", "inventory"])).toEqual([]);
  });

  it("recognises app keys only", () => {
    expect(isAppKey("quality")).toBe(true);
    expect(isAppKey("module")).toBe(false);
    expect(isAppKey(42)).toBe(false);
  });
});

describe("precision", () => {
  it("rounds half away from zero at six places", () => {
    expect(roundDecimal("1.0000005")).toBe("1.000001");
    expect(roundDecimal("-1.0000005")).toBe("-1.000001");
    expect(roundDecimal("2.5", 0)).toBe("3");
    expect(roundDecimal("-2.5", 0)).toBe("-3");
    expect(roundDecimal("1.0000004")).toBe("1");
    expect(roundDecimal("-0.0000001")).toBe("0");
  });

  it("does exact decimal arithmetic without float noise", () => {
    expect(addDecimal("0.1", "0.2")).toBe("0.3");
    expect(multiplyDecimal("1.005", "100")).toBe("100.5");
    expect(divideDecimal("1", "3")).toBe("0.333333");
    expect(divideDecimal("2", "3")).toBe("0.666667");
    expect(() => divideDecimal("1", "0")).toThrow();
  });

  it("compares after rounding to the scale", () => {
    expect(decimalEquals("0.98", "0.980000")).toBe(true);
    expect(decimalEquals("1", "1.0000004")).toBe(true);
    expect(decimalEquals("1", "1.000001")).toBe(false);
    expect(compareDecimal("-1", "0.5")).toBe(-1);
    expect(compareDecimal("10", "9.999999")).toBe(1);
  });

  it("counts significant decimals and validates input", () => {
    expect(decimalPlaces("1.500")).toBe(1);
    expect(decimalPlaces("12")).toBe(0);
    expect(isDecimalString("1e3")).toBe(false);
    expect(isDecimalString("-0.25")).toBe(true);
    expect(isDecimalString(" 1")).toBe(false);
    expect(() => roundDecimal("abc")).toThrow();
  });

  it("knows what fits numeric(18, 6)", () => {
    expect(fitsQuantityColumn("999999999999.999999")).toBe(true);
    expect(fitsQuantityColumn("999999999999.9999996")).toBe(false);
    expect(fitsQuantityColumn("1000000000000")).toBe(false);
  });

  it("splits a total so the parts add up exactly (largest remainder)", () => {
    const parts = splitDecimal("1", ["1", "1", "1"]);
    expect(parts).toEqual(["0.333334", "0.333333", "0.333333"]);
    expect(parts.reduce((sum, part) => addDecimal(sum, part), "0")).toBe("1");

    const uneven = splitDecimal("10", ["2", "1", "0"], 0);
    expect(uneven).toEqual(["7", "3", "0"]);

    const negative = splitDecimal("-1", ["1", "1", "1"]);
    expect(negative.reduce((sum, part) => addDecimal(sum, part), "0")).toBe(
      "-1",
    );

    expect(() => splitDecimal("1", ["0", "0"])).toThrow();
    expect(() => splitDecimal("1", ["-1", "2"])).toThrow();
    expect(() => splitDecimal("1", [])).toThrow();
  });
});

describe("units", () => {
  it("has unique codes, ignoring case, and Each is in the list", () => {
    const keys = STANDARD_UNITS.map((unit) => unitCodeKey(unit.code));
    expect(new Set(keys).size).toBe(keys.length);
    expect(STANDARD_UNITS.some((unit) => unit.code === "EA")).toBe(true);
  });

  it("points every standard factor at a base unit of the same dimension", () => {
    for (const unit of STANDARD_UNITS) {
      if (!unit.toBase) continue;
      const base = STANDARD_UNITS.find(
        (other) => other.code === unit.toBase?.code,
      );
      expect(base?.dimension).toBe(unit.dimension);
      expect(base?.toBase).toBeNull();
    }
  });

  const conversions = [
    { fromUnitId: "mm", toUnitId: "m", factor: "0.001" },
    { fromUnitId: "in", toUnitId: "m", factor: "0.0254" },
    { fromUnitId: "kg-custom", toUnitId: "g", factor: "1000" },
  ];

  it("converts through the base, both ways, rounding once", () => {
    expect(convertQuantity("1", "in", "mm", conversions)).toBe("25.4");
    expect(convertQuantity("25.4", "mm", "in", conversions)).toBe("1");
    expect(convertQuantity("1", "mm", "in", conversions)).toBe("0.03937");
    expect(convertQuantity("2", "g", "kg-custom", conversions)).toBe("0.002");
  });

  it("refuses units that do not convert (a mixed-unit quantity is never just multiplied)", () => {
    expect(convertQuantity("1", "mm", "g", conversions)).toBeNull();
    expect(conversionPath("mm", "mm", conversions)).toEqual([]);
  });
});
