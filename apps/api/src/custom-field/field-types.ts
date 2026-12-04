import { isValidDateString } from "../utils/calendar-date";

// The custom field types and how each one's value is stored. Every value is
// one text column; "" (or no row) means no value. List types store a JSON
// array, so one column still holds them and filters can read the elements.

export const CUSTOM_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "dropdown",
  "boolean",
  "multi_select",
  "person",
  "url",
  "datetime",
  "formula",
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/** Types whose value is a JSON array of elements. */
export const LIST_FIELD_TYPES = ["multi_select", "person"] as const;
/** Types that keep their choices in `options`. */
export const OPTION_FIELD_TYPES = ["dropdown", "multi_select"] as const;

export const MAX_URL_LENGTH = 2048;
export const MAX_PEOPLE = 20;
export const MAX_SELECTED_OPTIONS = 200;

export function isListFieldType(type: string): boolean {
  return (LIST_FIELD_TYPES as readonly string[]).includes(type);
}

export function isOptionFieldType(type: string): boolean {
  return (OPTION_FIELD_TYPES as readonly string[]).includes(type);
}

/** The elements of a stored list value; anything unreadable reads as none. */
export function parseListValue(value: string | null | undefined): string[] {
  if (!value || value[0] !== "[") return [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/** A list value as stored: "" when empty. */
export function encodeListValue(items: readonly string[]): string {
  return items.length === 0 ? "" : JSON.stringify(items);
}

/**
 * The elements of a list value a client sent: a JSON array of strings.
 * Returns null when the text is not one.
 */
export function readListInput(value: string): string[] | null {
  if (value[0] !== "[") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (
    !Array.isArray(parsed) ||
    parsed.some((item) => typeof item !== "string")
  ) {
    return null;
  }
  return [
    ...new Set((parsed as string[]).map((item) => item.trim()).filter(Boolean)),
  ];
}

/**
 * A safe absolute web address, normalised, or null: only http and https,
 * no user name or password, no whitespace or control characters.
 */
export function normalizeUrl(value: string): string | null {
  if (value.length > MAX_URL_LENGTH) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || !url.hostname) return null;
  const href = url.href;
  return href.length > MAX_URL_LENGTH ? null : href;
}

const DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A date and time with an offset ("Z" or "+05:30"), as the UTC ISO string it
 * is stored as; null otherwise. Without an offset the instant would depend
 * on the server's zone, so it is refused.
 */
export function normalizeDateTime(value: string): string | null {
  const match = DATETIME_PATTERN.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? 0) > 59) {
    return null;
  }
  if (!isValidDateString(`${year}-${month}-${day}`)) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  const iso = new Date(time).toISOString();
  // Years outside 0000-9999 serialise with a sign; refuse them.
  return iso.length === 24 ? iso : null;
}

/** Multi-select elements in the field's option order, unknown ones last. */
export function orderByOptions(
  items: readonly string[],
  options: readonly string[],
): string[] {
  const rank = (item: string) => {
    const index = options.indexOf(item);
    return index < 0 ? options.length : index;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}
