import { HTTPException } from "hono/http-exception";
import { isValidDateString } from "./calendar-date";

// Four-digit years only: "26" typed as a year becomes the year 26, and
// PostgreSQL and JavaScript disagree about years below 100 and above 9999.
const MIN_YEAR = 1900;
const MAX_YEAR = 9999;

/**
 * The instant a date string names, or null when it names none: not a date,
 * a day the calendar doesn't have (30 February, which Date would move into
 * March), or a year outside 1900 to 9999.
 */
export function parseDateInput(value: string): Date | null {
  const text = value.trim();
  if (!text) return null;
  const day = /^\d{4}-\d{2}-\d{2}(?=$|[T ])/.exec(text)?.[0];
  if (day && !isValidDateString(day)) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  const year = parsed.getUTCFullYear();
  return year < MIN_YEAR || year > MAX_YEAR ? null : parsed;
}

/**
 * Validates and parses a date string. Throws an HTTPException if the string
 * is empty or cannot be parsed into a valid Date.
 */
export function validateAndParseDate(dateStr: string, fieldName: string): Date {
  if (dateStr.trim() === "") {
    throw new HTTPException(400, {
      message: `${fieldName} cannot be an empty string. Please provide a valid date or omit the field.`,
    });
  }
  const parsed = parseDateInput(dateStr);
  if (!parsed) {
    throw new HTTPException(400, {
      message: `Invalid ${fieldName} "${dateStr}". Please provide a valid date string (e.g. "2025-01-15" or "2025-01-15T10:30:00Z").`,
    });
  }
  return parsed;
}

/**
 * Validates that startDate is not after dueDate when both are provided.
 * Throws an HTTPException if the date range is logically invalid.
 */
export function validateDateRange(
  startDate: Date | undefined | null,
  dueDate: Date | undefined | null,
): void {
  if (startDate && dueDate && startDate.getTime() > dueDate.getTime()) {
    throw new HTTPException(400, {
      message:
        "Start date cannot be after due date. Please adjust the date range.",
    });
  }
}
