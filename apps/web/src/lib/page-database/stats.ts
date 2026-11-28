import {
  type DatabaseProperty,
  type DatabasePropertyType,
  type DatabaseRow,
  type DatabaseStat,
  isEmptyCell,
  rowValue,
} from "@margaya/editor-schema";

// Column footer statistics. Each returns a number (or null when it has no
// answer, like the average of no numbers); the footer formats it.

const ANY: DatabaseStat[] = [
  "count",
  "countValues",
  "countUnique",
  "countEmpty",
  "countNotEmpty",
  "percentEmpty",
  "percentNotEmpty",
];
const NUMERIC: DatabaseStat[] = [
  "sum",
  "average",
  "median",
  "min",
  "max",
  "range",
];
const CHECKBOX: DatabaseStat[] = [
  "count",
  "countChecked",
  "countUnchecked",
  "percentChecked",
];

/** The statistics a property type offers, in menu order. */
export function statsFor(type: DatabasePropertyType): DatabaseStat[] {
  if (type === "checkbox") return CHECKBOX;
  if (type === "number" || type === "progress") return [...ANY, ...NUMERIC];
  return ANY;
}

/** Percent statistics read as a share, the rest in the property's unit. */
export function statKind(stat: DatabaseStat): "count" | "percent" | "value" {
  if (stat.startsWith("percent")) return "percent";
  if (NUMERIC.includes(stat)) return "value";
  return "count";
}

function uniqueKey(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  return [String(value)];
}

export function computeStat(
  property: DatabaseProperty,
  rows: DatabaseRow[],
  stat: DatabaseStat,
): number | null {
  const values = rows.map((row) => rowValue(row, property));
  const total = values.length;
  const filled = values.filter((value) => !isEmptyCell(value));
  const numbers = values
    .filter((value): value is number => typeof value === "number")
    .sort((a, b) => a - b);
  const share = (count: number) => (total === 0 ? 0 : (count / total) * 100);
  switch (stat) {
    case "count":
      return total;
    case "countValues":
      // Every value of a list cell counts on its own.
      return filled.reduce<number>(
        (sum, value) => sum + (Array.isArray(value) ? value.length : 1),
        0,
      );
    case "countUnique":
      return new Set(filled.flatMap(uniqueKey)).size;
    case "countEmpty":
      return total - filled.length;
    case "countNotEmpty":
      return filled.length;
    case "percentEmpty":
      return share(total - filled.length);
    case "percentNotEmpty":
      return share(filled.length);
    case "countChecked":
      return values.filter((value) => value === true).length;
    case "countUnchecked":
      return values.filter((value) => value !== true).length;
    case "percentChecked":
      return share(values.filter((value) => value === true).length);
    case "sum":
      return numbers.reduce((sum, value) => sum + value, 0);
    case "average":
      return numbers.length
        ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length
        : null;
    case "median": {
      if (!numbers.length) return null;
      const middle = Math.floor(numbers.length / 2);
      return numbers.length % 2
        ? (numbers[middle] ?? null)
        : ((numbers[middle - 1] ?? 0) + (numbers[middle] ?? 0)) / 2;
    }
    case "min":
      return numbers.length ? (numbers[0] ?? null) : null;
    case "max":
      return numbers.length ? (numbers[numbers.length - 1] ?? null) : null;
    case "range":
      return numbers.length
        ? (numbers[numbers.length - 1] ?? 0) - (numbers[0] ?? 0)
        : null;
  }
}
