import { parseMultiValue } from "@/lib/custom-field/values";
import { formatDateShort, formatDateTime } from "@/lib/format";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A person's name by user id; undefined for someone no longer around. */
export type PersonName = (userId: string) => string | undefined;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function dayLabel(value: string): string {
  // A date without a time: read it as that day, not UTC midnight.
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return formatDateShort(new Date(year ?? 0, (month ?? 1) - 1, day ?? 1));
}

/**
 * Entries of a multi-value: a stored JSON array, or one entry on its own (a
 * group key holds a single option or person).
 */
function entriesOf(value: string): string[] {
  return value.startsWith("[") ? parseMultiValue(value) : [value];
}

/** How a stored custom field value reads in cells and group headers. */
export function customFieldValueLabel(
  type: string | undefined,
  value: string,
  t: Translate,
  personName?: PersonName,
): string {
  if (!value) return "";
  if (type === "boolean") {
    if (value === "true") return t("tasks:customFieldValue.true");
    if (value === "false") return t("tasks:customFieldValue.false");
  }
  if (type === "date" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    return dayLabel(value);
  }
  if (type === "datetime") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : formatDateTime(date);
  }
  if (type === "formula" && DAY.test(value)) return dayLabel(value);
  if (type === "multi_select") return entriesOf(value).join(", ");
  if (type === "person") {
    return entriesOf(value)
      .map((id) => personName?.(id) ?? t("tasks:customFieldValue.formerMember"))
      .join(", ");
  }
  return value;
}

/** A field's dropdown options; anything else stored there reads as none. */
export function customFieldOptions(options: unknown): string[] {
  return Array.isArray(options)
    ? options.filter((option): option is string => typeof option === "string")
    : [];
}
