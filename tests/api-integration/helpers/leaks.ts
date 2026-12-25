/**
 * An answer without its random ids and times. Checking that a price stays out
 * by its bare digits needs this: an id or a millisecond holds any few digits
 * sooner or later, and the test fails by chance.
 */
export function withoutIds(text: string): string {
  return text
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?/g, "")
    .replace(/\b(?=[\w-]*[a-z])[\w-]{20,}\b/gi, "")
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, "");
}
