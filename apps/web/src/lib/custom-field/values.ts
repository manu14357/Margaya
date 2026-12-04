import { format, isValid } from "date-fns";
import { getExternalWebUrl } from "@/lib/external-url";

// How the web app reads and writes custom field values. The API stores every
// value as text: multi-select and person values are JSON arrays, a link is an
// http(s) URL, a date and time is a UTC ISO 8601 instant, and a formula holds
// its computed number or YYYY-MM-DD day.

export const CUSTOM_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "datetime",
  "dropdown",
  "multi_select",
  "boolean",
  "person",
  "url",
  "formula",
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/** Types the public request form may ask for. */
export const INTAKE_FIELD_TYPES: readonly string[] = [
  "text",
  "number",
  "date",
  "dropdown",
  "boolean",
  "multi_select",
  "url",
  "datetime",
];

/** Types that put a task in one group per value; a link or an instant don't group. */
export function isGroupableType(type: string | undefined): boolean {
  return type !== "url" && type !== "datetime";
}

/** Multi-select and person values hold several entries. */
export function isMultiValueType(type: string | undefined): boolean {
  return type === "multi_select" || type === "person";
}

/** Fields with a list of options to manage. */
export function hasOptions(type: string | undefined): boolean {
  return type === "dropdown" || type === "multi_select";
}

/** A formula is computed by the server; nothing edits it. */
export function isEditableType(type: string | undefined): boolean {
  return type !== "formula";
}

/** Person and formula fields have no default and can't be required. */
export function allowsDefault(type: string | undefined): boolean {
  return type !== "person" && type !== "formula";
}

const MAX_ENTRIES = 200;

/** The entries of a stored multi-value; anything unreadable reads as none. */
export function parseMultiValue(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is string => typeof entry === "string")
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

/**
 * Entries as a stored value: deduped, in `order` (a field's options) with
 * anything outside it last; "" when empty.
 */
export function encodeMultiValue(
  entries: readonly string[],
  order?: readonly string[],
): string {
  const unique = [...new Set(entries.filter(Boolean))];
  if (unique.length === 0) return "";
  if (order) {
    const rank = (entry: string) => {
      const index = order.indexOf(entry);
      return index < 0 ? order.length : index;
    };
    unique.sort((a, b) => rank(a) - rank(b));
  }
  return JSON.stringify(unique);
}

/** The value with `entry` added, or removed when it is already there. */
export function toggleMultiValue(
  value: string,
  entry: string,
  order?: readonly string[],
): string {
  const current = parseMultiValue(value);
  const next = current.includes(entry)
    ? current.filter((candidate) => candidate !== entry)
    : [...current, entry];
  return encodeMultiValue(next, order);
}

/** A link safe to open: http or https, without credentials; null otherwise. */
export function safeLinkHref(value: string | null | undefined): string | null {
  if (!value) return null;
  return getExternalWebUrl(value.trim());
}

/** The local day and "HH:mm" of a stored instant. */
export function datetimeParts(value: string | null | undefined): {
  day: Date | null;
  time: string;
} {
  if (!value) return { day: null, time: "" };
  const date = new Date(value);
  if (!isValid(date)) return { day: null, time: "" };
  return { day: date, time: format(date, "HH:mm") };
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** The instant of a local day at "HH:mm" (09:00 when unset), as UTC ISO. */
export function datetimeFromParts(day: Date, time: string): string {
  const match = TIME.exec(time) ?? TIME.exec("09:00");
  const local = new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    Number(match?.[1] ?? 9),
    Number(match?.[2] ?? 0),
  );
  return local.toISOString();
}

/** A stored instant as the value of a `datetime-local` input. */
export function datetimeToLocalInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  return isValid(date) ? format(date, "yyyy-MM-dd'T'HH:mm") : "";
}

/** A `datetime-local` input's value as a stored instant; "" when empty. */
export function datetimeFromLocalInput(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  return isValid(date) ? date.toISOString() : "";
}
