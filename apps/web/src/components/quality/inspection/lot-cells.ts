import type {
  LotCharacteristic,
  ReadingInput,
} from "@/fetchers/quality/inspection";
import { typedDecimal } from "@/lib/typed-decimal";

/** One grid cell: a characteristic and a sample counted from 1. */
export const cellKey = (characteristicId: string, sampleIndex: number) =>
  `${characteristicId}|${sampleIndex}`;

/** A typed number ("9,95" too); null when empty, NaN when not a number. */
export function toNumber(value: string): number | null {
  const trimmed = typedDecimal(value);
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** The reading a cell's text stands for; every field null clears the cell. */
export function readingOf(
  kind: LotCharacteristic["kind"],
  text: string,
): Pick<ReadingInput, "numberValue" | "result" | "choiceValue"> {
  if (kind === "number") {
    const value = toNumber(text);
    return {
      numberValue: value === null || Number.isNaN(value) ? null : value,
      result: null,
      choiceValue: null,
    };
  }
  if (kind === "pass_fail") {
    return {
      numberValue: null,
      result: text === "pass" || text === "fail" ? text : null,
      choiceValue: null,
    };
  }
  return { numberValue: null, result: null, choiceValue: text.trim() || null };
}

/**
 * The pass/fail cells that have no result yet, as cell keys: every sample of
 * every pass/fail characteristic, the ones not shown yet included.
 */
export function emptyPassFailCells(
  columns: readonly Pick<LotCharacteristic, "id" | "kind" | "samples">[],
  cellValue: (key: string) => string,
): string[] {
  const keys: string[] = [];
  for (const column of columns) {
    if (column.kind !== "pass_fail") continue;
    for (let sample = 1; sample <= column.samples; sample++) {
      const key = cellKey(column.id, sample);
      if (!cellValue(key)) keys.push(key);
    }
  }
  return keys;
}
