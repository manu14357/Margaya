import { parseListValue } from "../custom-field/field-types";
import { shiftDate as addDays } from "../utils/calendar-date";
import { todayInTimezone } from "../utils/zoned-date";
import type { CustomFieldOp, NumberOp } from "./vocabulary";

// Custom field comparisons, kept apart from the rest of the rule logic so a
// new field type only adds a family here. Values are stored as text; each
// family reads them its own way: numbers in order, list types (JSON arrays)
// element by element, dates by day and date-times by instant. A value a
// comparison can't read never matches it.

/** How a field's values compare, from its type (and a formula's result). */
export type FieldFamily =
  | "number"
  | "date"
  | "datetime"
  | "list"
  | "text"
  | "choice"
  | "other";

export function fieldFamily(
  type: string,
  formulaResult?: string | null,
): FieldFamily {
  switch (type) {
    case "number":
      return "number";
    case "formula":
      return formulaResult === "date" ? "date" : "number";
    case "date":
      return "date";
    case "datetime":
      return "datetime";
    case "multi_select":
    case "person":
      return "list";
    case "text":
    case "url":
      return "text";
    case "dropdown":
    case "boolean":
      return "choice";
    default:
      return "other";
  }
}

const PRESENCE_OPS = ["empty", "not_empty"] as const;
const EQUALITY_OPS = ["equals", "not_equals", ...PRESENCE_OPS] as const;

/** The operators a condition on a field of this family may use. */
export const OPS_BY_FAMILY: Readonly<
  Record<FieldFamily, readonly CustomFieldOp[]>
> = {
  number: [...EQUALITY_OPS, "gt", "gte", "lt", "lte", "between"],
  date: [...EQUALITY_OPS, "before", "after", "within_next", "within_last"],
  datetime: [...PRESENCE_OPS, "before", "after", "within_next", "within_last"],
  list: [...PRESENCE_OPS, "contains_any", "contains_all", "contains_none"],
  text: [...EQUALITY_OPS, "contains", "not_contains"],
  choice: EQUALITY_OPS,
  other: EQUALITY_OPS,
};

const NUMBER_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const DAY_TEXT = /^\d{4}-\d{2}-\d{2}/;

/** The number a stored text holds, or null when it holds none. */
export function orderedValue(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const text = raw.trim();
  if (!NUMBER_TEXT.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** The day (YYYY-MM-DD) a date value falls on, or null. */
export function dayValue(raw: string | null | undefined): string | null {
  const match = raw ? DAY_TEXT.exec(raw.trim()) : null;
  return match ? match[0] : null;
}

/** The instant (ms) a date-time value names, or null. */
export function instantValue(raw: string | null | undefined): number | null {
  if (!raw?.includes("T")) return null;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : time;
}

export function meetsNumberOp(
  value: number,
  op: NumberOp,
  bound: number,
): boolean {
  switch (op) {
    case "gt":
      return value > bound;
    case "gte":
      return value >= bound;
    case "lt":
      return value < bound;
    case "lte":
      return value <= bound;
  }
}

/** What a custom field condition compares with. */
export type FieldCriterion = {
  op: CustomFieldOp;
  value?: string;
  to?: string;
  values?: readonly string[];
  amount?: number;
  unit?: "hours" | "days";
};

/** The clock relative date checks read; the engine passes it in. */
export type FieldClock = { now: Date; timeZone: string };

const HOUR_MS = 3_600_000;

function timeMatches(
  text: string,
  criterion: FieldCriterion,
  clock: FieldClock | undefined,
): boolean {
  const { op } = criterion;
  const instant = instantValue(text);
  const day = dayValue(text);
  // A date-time compares by instant, a date by day.
  if (op === "before" || op === "after") {
    const boundInstant = instantValue(criterion.value);
    if (instant !== null && boundInstant !== null) {
      return op === "before" ? instant < boundInstant : instant > boundInstant;
    }
    const boundDay = dayValue(criterion.value);
    if (day === null || boundDay === null || instant !== null) return false;
    return op === "before" ? day < boundDay : day > boundDay;
  }
  const amount = criterion.amount;
  if (!clock || !amount) return false;
  const now = clock.now.getTime();
  if (instant !== null) {
    const span = amount * (criterion.unit === "hours" ? HOUR_MS : 24 * HOUR_MS);
    return op === "within_next"
      ? instant >= now && instant <= now + span
      : instant <= now && instant >= now - span;
  }
  if (day === null || criterion.unit === "hours") return false;
  const today = todayInTimezone(clock.timeZone, clock.now);
  return op === "within_next"
    ? day >= today && day <= addDays(today, amount)
    : day <= today && day >= addDays(today, -amount);
}

/** Whether a stored custom field value meets a condition. */
export function customFieldMatches(
  stored: string | null | undefined,
  criterion: FieldCriterion,
  clock?: FieldClock,
): boolean {
  const text = stored ?? "";
  const { op, value } = criterion;
  switch (op) {
    case "equals":
      return text === (value ?? "");
    case "not_equals":
      return text !== (value ?? "");
    case "empty":
      return text.trim() === "";
    case "not_empty":
      return text.trim() !== "";
    case "contains":
    case "not_contains": {
      const hit =
        value !== undefined &&
        value !== "" &&
        text.toLocaleLowerCase().includes(value.toLocaleLowerCase());
      return op === "contains" ? hit : !hit;
    }
    case "contains_any":
    case "contains_all":
    case "contains_none": {
      const items = new Set(parseListValue(text));
      const wanted = criterion.values ?? [];
      if (op === "contains_none") return !wanted.some((v) => items.has(v));
      if (wanted.length === 0) return false;
      return op === "contains_any"
        ? wanted.some((v) => items.has(v))
        : wanted.every((v) => items.has(v));
    }
    case "before":
    case "after":
    case "within_next":
    case "within_last":
      return timeMatches(text, criterion, clock);
    case "between": {
      const current = orderedValue(text);
      const low = orderedValue(value);
      const high = orderedValue(criterion.to);
      if (current === null || low === null || high === null) return false;
      return current >= Math.min(low, high) && current <= Math.max(low, high);
    }
    default: {
      const current = orderedValue(text);
      const bound = orderedValue(value);
      if (current === null || bound === null) return false;
      return meetsNumberOp(current, op, bound);
    }
  }
}

/**
 * Whether a change crossed a threshold: the new value meets it and the old
 * one did not. An empty old value never meets it.
 */
export function crossedThreshold(
  from: string | null | undefined,
  to: string | null | undefined,
  op: NumberOp,
  bound: number,
): boolean {
  const next = orderedValue(to);
  if (next === null || !meetsNumberOp(next, op, bound)) return false;
  const before = orderedValue(from);
  return before === null || !meetsNumberOp(before, op, bound);
}

/**
 * Whether a change matches a trigger's `to`: the exact new value, or for a
 * list value an element that was added.
 */
export function changedTo(
  from: string | null | undefined,
  to: string | null | undefined,
  wanted: string,
): boolean {
  const next = to ?? "";
  if (next === wanted) return true;
  const added = parseListValue(next);
  if (added.length === 0) return false;
  return added.includes(wanted) && !parseListValue(from).includes(wanted);
}
