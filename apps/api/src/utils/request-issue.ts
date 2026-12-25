import type { z } from "zod";
import { INPUT_DAY_MESSAGE } from "./calendar-date";

type Issue = z.core.$ZodIssue;

/** Zod's own wording ("Too small: expected string to have >=1 characters"). */
const LIBRARY_WORDING =
  /^(?:(?:Too small|Too big|Invalid input): expected |Invalid string: must match pattern |Invalid ISO date$|Invalid option: expected )/u;

function wrongType(issue: Issue): string | null {
  if (issue.code !== "invalid_type") return null;
  if (issue.message.endsWith("undefined")) return "is missing";
  if (issue.message.endsWith("received null")) return "can't be empty";
  const expected: string = issue.expected;
  if (expected === "int") return "must be a whole number";
  if (expected === "number") return "must be a number";
  if (expected === "string") return "must be text";
  return null;
}

function wrongFormat(issue: Issue): string | null {
  if (issue.code === "invalid_value") {
    return `must be one of: ${issue.values.map(String).join(", ")}`;
  }
  if (issue.code !== "invalid_format") return null;
  return issue.format === "date"
    ? INPUT_DAY_MESSAGE
    : "isn't written the right way";
}

function limit(issue: Issue): string | null {
  if (issue.code !== "too_small" && issue.code !== "too_big") return null;
  const least = issue.code === "too_small";
  const value = String(least ? issue.minimum : issue.maximum);
  const edge =
    issue.inclusive === false
      ? least
        ? "more than"
        : "less than"
      : least
        ? "at least"
        : "at most";
  if (issue.origin === "string") {
    if (least && value === "1") return "can't be empty";
    return `needs ${edge} ${value} characters`;
  }
  if (issue.origin === "array" || issue.origin === "set") {
    if (least && value === "1") return "needs at least one entry";
    return `needs ${edge} ${value} entries`;
  }
  return `must be ${edge} ${value}`;
}

/**
 * What is wrong with a request, in words a person can act on: these messages
 * end up in toasts. A message the schema wrote itself is kept.
 */
export function requestIssueMessage(issue: Issue): string {
  if (!LIBRARY_WORDING.test(issue.message)) return issue.message;
  return (
    wrongType(issue) ?? wrongFormat(issue) ?? limit(issue) ?? issue.message
  );
}
