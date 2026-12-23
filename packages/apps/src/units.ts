import { QUANTITY_SCALE, scaleByFactors } from "./precision.js";

/**
 * Units of measure: a platform service every workspace member may read,
 * whether or not an app is on. The standard list below is seeded into a
 * workspace the first time it reads its units. Each standard unit carries
 * its factor to its dimension's base unit, seeded as a conversion row, so
 * any two standard units of one dimension convert through the base.
 */

export const UNIT_DIMENSIONS = [
  "count",
  "length",
  "mass",
  "volume",
  "area",
  "time",
] as const;
export type UnitDimension = (typeof UNIT_DIMENSIONS)[number];

export const UNIT_SYSTEMS = ["metric", "imperial"] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export const UNIT_CODE_MAX_LENGTH = 10;
export const UNIT_NAME_MAX_LENGTH = 50;
export const UNIT_MAX_DECIMALS = 6;

/** "Each": always on, never renamed, turned off or deleted. */
export const EACH_UNIT_CODE = "EA";

export type StandardUnit = {
  code: string;
  /** English name stored on seeding; the web shows `nameKey` while it is unchanged. */
  name: string;
  /** Static i18n key of the unit's name. */
  nameKey: string;
  dimension: UnitDimension;
  /** `neutral` units (counts, time) are on in both systems. */
  system: UnitSystem | "neutral";
  decimals: number;
  /** Code of the dimension's base unit and this unit's factor to it; null for the base itself. */
  toBase: { code: string; factor: string } | null;
};

export const STANDARD_UNITS: readonly StandardUnit[] = [
  {
    code: "EA",
    name: "Each",
    nameKey: "apps:units.standard.each",
    dimension: "count",
    system: "neutral",
    decimals: 0,
    toBase: null,
  },
  {
    code: "PR",
    name: "Pair",
    nameKey: "apps:units.standard.pair",
    dimension: "count",
    system: "neutral",
    decimals: 0,
    toBase: { code: "EA", factor: "2" },
  },
  {
    code: "DZ",
    name: "Dozen",
    nameKey: "apps:units.standard.dozen",
    dimension: "count",
    system: "neutral",
    decimals: 0,
    toBase: { code: "EA", factor: "12" },
  },
  {
    code: "SET",
    name: "Set",
    nameKey: "apps:units.standard.set",
    dimension: "count",
    system: "neutral",
    decimals: 0,
    toBase: null,
  },
  {
    code: "BOX",
    name: "Box",
    nameKey: "apps:units.standard.box",
    dimension: "count",
    system: "neutral",
    decimals: 0,
    toBase: null,
  },
  {
    code: "ROLL",
    name: "Roll",
    nameKey: "apps:units.standard.roll",
    dimension: "count",
    system: "neutral",
    decimals: 0,
    toBase: null,
  },
  {
    code: "mm",
    name: "Millimetre",
    nameKey: "apps:units.standard.millimetre",
    dimension: "length",
    system: "metric",
    decimals: 2,
    toBase: { code: "m", factor: "0.001" },
  },
  {
    code: "cm",
    name: "Centimetre",
    nameKey: "apps:units.standard.centimetre",
    dimension: "length",
    system: "metric",
    decimals: 2,
    toBase: { code: "m", factor: "0.01" },
  },
  {
    code: "m",
    name: "Metre",
    nameKey: "apps:units.standard.metre",
    dimension: "length",
    system: "metric",
    decimals: 3,
    toBase: null,
  },
  {
    code: "km",
    name: "Kilometre",
    nameKey: "apps:units.standard.kilometre",
    dimension: "length",
    system: "metric",
    decimals: 3,
    toBase: { code: "m", factor: "1000" },
  },
  {
    code: "in",
    name: "Inch",
    nameKey: "apps:units.standard.inch",
    dimension: "length",
    system: "imperial",
    decimals: 3,
    toBase: { code: "m", factor: "0.0254" },
  },
  {
    code: "ft",
    name: "Foot",
    nameKey: "apps:units.standard.foot",
    dimension: "length",
    system: "imperial",
    decimals: 3,
    toBase: { code: "m", factor: "0.3048" },
  },
  {
    code: "yd",
    name: "Yard",
    nameKey: "apps:units.standard.yard",
    dimension: "length",
    system: "imperial",
    decimals: 3,
    toBase: { code: "m", factor: "0.9144" },
  },
  {
    code: "g",
    name: "Gram",
    nameKey: "apps:units.standard.gram",
    dimension: "mass",
    system: "metric",
    decimals: 2,
    toBase: { code: "kg", factor: "0.001" },
  },
  {
    code: "kg",
    name: "Kilogram",
    nameKey: "apps:units.standard.kilogram",
    dimension: "mass",
    system: "metric",
    decimals: 3,
    toBase: null,
  },
  {
    code: "t",
    name: "Tonne",
    nameKey: "apps:units.standard.tonne",
    dimension: "mass",
    system: "metric",
    decimals: 3,
    toBase: { code: "kg", factor: "1000" },
  },
  {
    code: "oz",
    name: "Ounce",
    nameKey: "apps:units.standard.ounce",
    dimension: "mass",
    system: "imperial",
    decimals: 2,
    toBase: { code: "kg", factor: "0.028349523125" },
  },
  {
    code: "lb",
    name: "Pound",
    nameKey: "apps:units.standard.pound",
    dimension: "mass",
    system: "imperial",
    decimals: 3,
    toBase: { code: "kg", factor: "0.45359237" },
  },
  {
    code: "mL",
    name: "Millilitre",
    nameKey: "apps:units.standard.millilitre",
    dimension: "volume",
    system: "metric",
    decimals: 1,
    toBase: { code: "L", factor: "0.001" },
  },
  {
    code: "L",
    name: "Litre",
    nameKey: "apps:units.standard.litre",
    dimension: "volume",
    system: "metric",
    decimals: 3,
    toBase: null,
  },
  {
    code: "m3",
    name: "Cubic metre",
    nameKey: "apps:units.standard.cubicMetre",
    dimension: "volume",
    system: "metric",
    decimals: 3,
    toBase: { code: "L", factor: "1000" },
  },
  {
    code: "gal",
    name: "Gallon (US)",
    nameKey: "apps:units.standard.gallon",
    dimension: "volume",
    system: "imperial",
    decimals: 3,
    toBase: { code: "L", factor: "3.785411784" },
  },
  {
    code: "ft3",
    name: "Cubic foot",
    nameKey: "apps:units.standard.cubicFoot",
    dimension: "volume",
    system: "imperial",
    decimals: 3,
    toBase: { code: "L", factor: "28.316846592" },
  },
  {
    code: "m2",
    name: "Square metre",
    nameKey: "apps:units.standard.squareMetre",
    dimension: "area",
    system: "metric",
    decimals: 3,
    toBase: null,
  },
  {
    code: "ft2",
    name: "Square foot",
    nameKey: "apps:units.standard.squareFoot",
    dimension: "area",
    system: "imperial",
    decimals: 3,
    toBase: { code: "m2", factor: "0.09290304" },
  },
  {
    code: "s",
    name: "Second",
    nameKey: "apps:units.standard.second",
    dimension: "time",
    system: "neutral",
    decimals: 0,
    toBase: null,
  },
  {
    code: "min",
    name: "Minute",
    nameKey: "apps:units.standard.minute",
    dimension: "time",
    system: "neutral",
    decimals: 2,
    toBase: { code: "s", factor: "60" },
  },
  {
    code: "h",
    name: "Hour",
    nameKey: "apps:units.standard.hour",
    dimension: "time",
    system: "neutral",
    decimals: 2,
    toBase: { code: "s", factor: "3600" },
  },
  {
    code: "d",
    name: "Day",
    nameKey: "apps:units.standard.day",
    dimension: "time",
    system: "neutral",
    decimals: 2,
    toBase: { code: "s", factor: "86400" },
  },
];

export function getStandardUnit(code: string): StandardUnit | undefined {
  return STANDARD_UNITS.find((unit) => unit.code === code);
}

/** Whether a standard unit starts on for a workspace that uses `system`. */
export function isStandardUnitActive(
  unit: StandardUnit,
  system: UnitSystem,
): boolean {
  return unit.system === "neutral" || unit.system === system;
}

/** Codes keep their case, but two codes may not differ only by case. */
export function unitCodeKey(code: string): string {
  return code.trim().toLowerCase();
}

export type ConversionEdge = {
  fromUnitId: string;
  toUnitId: string;
  factor: string;
};

/**
 * The factors that turn `fromUnitId` into `toUnitId` through the stored
 * conversions (each usable both ways), shortest path first; null when no
 * path exists. A conversion row says one `from` equals `factor` `to`.
 */
export function conversionPath(
  fromUnitId: string,
  toUnitId: string,
  conversions: readonly ConversionEdge[],
): { factor: string; invert: boolean }[] | null {
  if (fromUnitId === toUnitId) return [];
  const neighbours = new Map<
    string,
    { to: string; factor: string; invert: boolean }[]
  >();
  const add = (
    from: string,
    entry: { to: string; factor: string; invert: boolean },
  ) => {
    const list = neighbours.get(from) ?? [];
    list.push(entry);
    neighbours.set(from, list);
  };
  for (const edge of conversions) {
    add(edge.fromUnitId, {
      to: edge.toUnitId,
      factor: edge.factor,
      invert: false,
    });
    add(edge.toUnitId, {
      to: edge.fromUnitId,
      factor: edge.factor,
      invert: true,
    });
  }
  const previous = new Map<
    string,
    { from: string; factor: string; invert: boolean }
  >();
  const queue = [fromUnitId];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const next of neighbours.get(current) ?? []) {
      if (seen.has(next.to)) continue;
      seen.add(next.to);
      previous.set(next.to, {
        from: current,
        factor: next.factor,
        invert: next.invert,
      });
      if (next.to === toUnitId) {
        const steps: { factor: string; invert: boolean }[] = [];
        let at = toUnitId;
        while (at !== fromUnitId) {
          const step = previous.get(at);
          if (!step) return null;
          steps.unshift({ factor: step.factor, invert: step.invert });
          at = step.from;
        }
        return steps;
      }
      queue.push(next.to);
    }
  }
  return null;
}

/**
 * Converts a quantity between two units through the stored conversions,
 * rounding once at the end. Null when the units do not convert (different
 * dimensions, or no conversion stored). Every place that mixes units must
 * convert through this; never multiply quantities of different units.
 */
export function convertQuantity(
  quantity: string,
  fromUnitId: string,
  toUnitId: string,
  conversions: readonly ConversionEdge[],
  scale: number = QUANTITY_SCALE,
): string | null {
  const path = conversionPath(fromUnitId, toUnitId, conversions);
  return path ? scaleByFactors(quantity, path, scale) : null;
}
