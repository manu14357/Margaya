import type { z } from "../openapi";

/**
 * The export URL's filters, read with the list's own query schema one key
 * at a time: a valid value is kept, and an unknown key or a value the list
 * would refuse drops out, so a stale link exports the wider list instead of
 * failing.
 */
export function pickListFilters<Shape extends z.ZodRawShape>(
  shape: Shape,
  query: Record<string, string>,
): Partial<{ [Key in keyof Shape]: z.output<Shape[Key]> }> {
  const picked: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(shape)) {
    const raw = query[key];
    if (raw === undefined || raw === "") continue;
    const parsed = (schema as z.ZodType).safeParse(raw);
    if (parsed.success && parsed.data !== undefined) picked[key] = parsed.data;
  }
  return picked as Partial<{ [Key in keyof Shape]: z.output<Shape[Key]> }>;
}
