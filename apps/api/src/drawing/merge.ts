import type { DrawingBox } from "../database/schema";
import { type ParseOptions, parseDimension } from "./parse-dimension";

// Several balloons made into one: the parts of a callout that was read in
// pieces ("Ø12" and "±0.05"), or the same size written twice.

export type Mergeable = {
  text: string;
  quantity: number;
  boxes: DrawingBox[];
  nominal: number | null;
  lowerLimit: number | null;
  upperLimit: number | null;
  unit: string | null;
  note: string | null;
};

const plain = (text: string) => text.replace(/\s+/g, "").toLowerCase();

/**
 * What the kept balloon says after taking the others in: every box, their
 * notes, and the callout read again when its parts make one. Values a person
 * typed stay; only empty ones are filled.
 */
export function mergeBalloons<T extends Mergeable>(
  target: T,
  others: readonly Mergeable[],
  options: ParseOptions,
): T {
  const texts: string[] = [];
  for (const entry of [target, ...others]) {
    const text = entry.text.trim();
    if (text && !texts.some((seen) => plain(seen) === plain(text))) {
      texts.push(text);
    }
  }
  const joined = texts.join(" ");
  const parsed = texts.length > 1 ? parseDimension(joined, options) : null;
  const first = <K extends "nominal" | "lowerLimit" | "upperLimit" | "unit">(
    key: K,
  ) => [target, ...others].find((entry) => entry[key] !== null)?.[key] ?? null;
  // Limits belong together: a pair is taken from one balloon, never mixed.
  const limited =
    [target, ...others].find(
      (entry) => entry.lowerLimit !== null || entry.upperLimit !== null,
    ) ?? target;
  const notes = [
    ...new Set(
      [target, ...others].flatMap((entry) => entry.note?.trim() || []),
    ),
  ];
  const boxes = [target, ...others].flatMap((entry) => entry.boxes);
  return {
    ...target,
    text: (parsed?.text ?? target.text) || joined,
    boxes: boxes.filter(
      (box, at) =>
        boxes.findIndex(
          (other) =>
            other.page === box.page &&
            Math.abs(other.x - box.x) < 1e-4 &&
            Math.abs(other.y - box.y) < 1e-4,
        ) === at,
    ),
    quantity: Math.max(target.quantity, parsed?.quantity ?? 1),
    nominal: target.nominal ?? parsed?.nominal ?? first("nominal"),
    lowerLimit:
      parsed && target.lowerLimit === null && target.upperLimit === null
        ? parsed.lower
        : limited.lowerLimit,
    upperLimit:
      parsed && target.lowerLimit === null && target.upperLimit === null
        ? parsed.upper
        : limited.upperLimit,
    unit: target.unit ?? parsed?.unit ?? first("unit"),
    note: notes.join("\n") || null,
  };
}
