/**
 * A decimal comma becomes a point; anything else stays for the caller to
 * check. Null for a comma that could mean something else: "1,234" is a
 * thousand to some and one to others, so nobody's thousand is quietly read
 * as one. Only a file split by semicolons says that its commas are decimal.
 */
export function decimalPoint(text: string, semicolons = false): string | null {
  if (!text.includes(",")) return text;
  const single = /^[+-]?\d*,(\d+)$/.exec(text);
  if (!single || (!semicolons && single[1]?.length === 3)) return null;
  return text.replace(",", ".");
}
