import { createId } from "@paralleldrive/cuid2";
import { HTTPException } from "hono/http-exception";
import type { z } from "../openapi";
import { type inspectionSectionInput, MAX_ITEMS } from "./schema";
import { isGraded, toleranceLimits } from "./scoring";
import type { InspectionItem, InspectionSection } from "./types";

type SectionInput = z.infer<typeof inspectionSectionInput>;

/**
 * Turns the builder's sections into the stored shape: ids for new sections
 * and items, defaults filled, options that do not apply to the item's kind
 * cleared. Throws 400 for duplicate ids, inverted limits or an empty list.
 */
export function normalizeSections(input: SectionInput[]): InspectionSection[] {
  const seen = new Set<string>();
  const claim = (id: string | undefined) => {
    const value = id ?? createId().slice(0, 12);
    if (seen.has(value)) {
      throw new HTTPException(400, {
        message: `Duplicate section or item id: ${value}`,
      });
    }
    seen.add(value);
    return value;
  };

  let count = 0;
  const sections = input.map((section) => ({
    id: claim(section.id),
    title: section.title?.trim() ?? "",
    items: section.items.map((item): InspectionItem => {
      count += 1;
      const graded = isGraded(item);
      const isNumber = item.kind === "number";
      const tolerance = isNumber ? toleranceOf(item) : null;
      const min = tolerance
        ? tolerance.min
        : isNumber
          ? (item.min ?? null)
          : null;
      const max = tolerance
        ? tolerance.max
        : isNumber
          ? (item.max ?? null)
          : null;
      if (min !== null && max !== null && min > max) {
        throw new HTTPException(400, {
          message: `"${item.label}": the minimum is above the maximum`,
        });
      }
      return {
        id: claim(item.id),
        kind: item.kind,
        label: item.label.trim(),
        help: item.help?.trim() || null,
        required: item.required ?? false,
        photoOnFail: graded ? (item.photoOnFail ?? false) : false,
        critical: graded ? (item.critical ?? false) : false,
        weight: graded ? (item.weight ?? 1) : 0,
        min,
        max,
        unit: isNumber ? item.unit?.trim() || null : null,
        // Only set when used, so versions saved before tolerances existed
        // compare equal and do not create a new version.
        ...(tolerance
          ? {
              nominal: tolerance.nominal,
              tolPlus: tolerance.tolPlus,
              tolMinus: tolerance.tolMinus,
            }
          : {}),
      };
    }),
  }));

  if (count === 0) {
    throw new HTTPException(400, {
      message: "A checklist needs at least one item",
    });
  }
  if (count > MAX_ITEMS) {
    throw new HTTPException(400, {
      message: `A checklist holds at most ${MAX_ITEMS} items`,
    });
  }
  return sections;
}

/**
 * A number item's nominal ± tolerance and the limits it gives, or null when
 * it uses plain limits. Refuses a mix of both, and negative tolerances.
 */
function toleranceOf(item: SectionInput["items"][number]) {
  const nominal = item.nominal ?? null;
  const tolPlus = item.tolPlus ?? null;
  const tolMinus = item.tolMinus ?? null;
  if (nominal === null) {
    if (tolPlus !== null || tolMinus !== null) {
      throw new HTTPException(400, {
        message: `"${item.label}": tolerances need a nominal value`,
      });
    }
    return null;
  }
  if ((item.min ?? null) !== null || (item.max ?? null) !== null) {
    throw new HTTPException(400, {
      message: `"${item.label}": give either a nominal with tolerances, or a minimum and maximum`,
    });
  }
  if (tolPlus === null && tolMinus === null) {
    throw new HTTPException(400, {
      message: `"${item.label}": a nominal value needs a plus or minus tolerance`,
    });
  }
  const plus = tolPlus ?? 0;
  const minus = tolMinus ?? 0;
  return {
    nominal,
    tolPlus: plus,
    tolMinus: minus,
    ...toleranceLimits(nominal, plus, minus),
  };
}

// jsonb does not keep key order, so compare with sorted keys.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, inner]) => inner !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([key, inner]) => `${JSON.stringify(key)}:${canonical(inner)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Whether two stored definitions differ (a new version is needed). */
export function sectionsDiffer(
  a: readonly InspectionSection[],
  b: readonly InspectionSection[],
): boolean {
  return canonical(a) !== canonical(b);
}
