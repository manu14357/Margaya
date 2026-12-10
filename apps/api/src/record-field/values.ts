import {
  encodeListValue,
  normalizeUrl,
  parseListValue,
  readListInput,
} from "../custom-field/field-types";
import { isValidDateString } from "../utils/calendar-date";

// Custom fields on app records: the types (a subset of the task custom
// field types, stored the same way: one text value, lists as a JSON array)
// and the check every value passes before it is saved.

export const RECORD_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "dropdown",
  "boolean",
  "multi_select",
  "url",
] as const;
export type RecordFieldType = (typeof RECORD_FIELD_TYPES)[number];

export const MAX_FIELD_TEXT = 2000;
export const MAX_FIELD_OPTIONS = 100;
export const MAX_FIELDS_PER_TYPE = 50;
export const MAX_RECORD_TAGS = 30;
export const MAX_TAG_LENGTH = 40;

export type FieldDefinitionLike = {
  type: string;
  options: readonly string[];
};

export type FieldValueResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

/**
 * The stored text of a value sent for `definition`, or an error. "" means
 * no value (the caller deletes the row).
 */
export function normalizeFieldValue(
  definition: FieldDefinitionLike,
  raw: string,
): FieldValueResult {
  const value = raw.trim();
  if (value === "") return { ok: true, value: "" };
  switch (definition.type) {
    case "text":
      return value.length > MAX_FIELD_TEXT
        ? { ok: false, error: `at most ${MAX_FIELD_TEXT} characters` }
        : { ok: true, value };
    case "number": {
      const number = Number(value);
      return /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(value) &&
        Number.isFinite(number)
        ? { ok: true, value: String(number) }
        : { ok: false, error: "not a number" };
    }
    case "date":
      return isValidDateString(value)
        ? { ok: true, value }
        : { ok: false, error: "not a date (YYYY-MM-DD)" };
    case "boolean":
      return value === "true" || value === "false"
        ? { ok: true, value: value === "true" ? "true" : "" }
        : { ok: false, error: "must be true or false" };
    case "dropdown":
      return definition.options.includes(value)
        ? { ok: true, value }
        : { ok: false, error: "not one of the field's options" };
    case "multi_select": {
      const items = readListInput(value);
      if (!items)
        return { ok: false, error: "must be a JSON array of options" };
      if (items.some((item) => !definition.options.includes(item))) {
        return { ok: false, error: "not one of the field's options" };
      }
      const ordered = definition.options.filter((option) =>
        items.includes(option),
      );
      return { ok: true, value: encodeListValue(ordered) };
    }
    case "url": {
      const url = normalizeUrl(value);
      return url
        ? { ok: true, value: url }
        : { ok: false, error: "not a web address (http or https)" };
    }
    default:
      return { ok: false, error: "unknown field type" };
  }
}

/** Field options as stored: trimmed, unique, non-empty, at most the cap. */
export function cleanOptions(options: readonly string[]): string[] {
  return [
    ...new Set(options.map((option) => option.trim()).filter(Boolean)),
  ].slice(0, MAX_FIELD_OPTIONS);
}

/** A field key from its name: lower-case letters, digits and underscores. */
export function fieldKeyOf(name: string): string {
  const key = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return key || "field";
}

/** Tags as stored: trimmed, single-spaced, unique ignoring case, capped. */
export function cleanTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.replace(/\s+/g, " ").trim().slice(0, MAX_TAG_LENGTH);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

export { parseListValue };
