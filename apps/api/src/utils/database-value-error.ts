// Text, numbers and dates PostgreSQL itself refuses to store. Routes check
// what they expect, but a value of the right type can still be unstorable (a
// NUL character, a number past the column's range), and that is the request's
// fault, not the server's: it answers 400 instead of 500.
const MESSAGES: Record<string, string> = {
  "22021": "Remove the invisible control characters from the text",
  "22P05": "Remove the invisible control characters from the text",
  "22001": "A text is too long",
  // An indexed text over the index's row size.
  "54000": "A text is too long",
  "22003": "A number is too large",
  "22007": "A date isn't valid",
  "22008": "A date is out of range",
  "22P02": "A value has the wrong format",
};

/** What to tell the caller when the database refused a value, else null. */
export function databaseValueMessage(error: unknown): string | null {
  // Drizzle wraps the driver's error in `cause`.
  for (let current = error, depth = 0; current && depth < 5; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && Object.hasOwn(MESSAGES, code)) {
      return MESSAGES[code] ?? null;
    }
    current = cause;
  }
  return null;
}
