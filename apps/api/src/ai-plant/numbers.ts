// Pure checks on the numbers in a model's wording. A measurement, limit or
// quantity must come from what the model was given: a number it added or
// changed is shown to the person as such, never taken over silently.

/** ASCII digits for any script's digits ("१२" → "12", "２" → "2"). */
function asciiDigits(text: string): string {
  return text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) as number;
    if (code < 0x80) return digit;
    // Every script's ten digits sit in one run that starts at its zero.
    let zero = code;
    while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) {
      zero--;
    }
    return String(code - zero);
  });
}

/**
 * One spelling per number: "2,50" and "2.5" are the same. Three digits after
 * a separator stay as they are, because "1.000" may be one or a thousand.
 */
function canonical(raw: string): string {
  const dotted = raw.replace(/[,٫٬]/g, ".");
  const parts = dotted.split(".");
  if (parts.length > 2) {
    const last = parts.pop() as string;
    return canonical(`${parts.join("")}.${last}`);
  }
  const whole = (parts[0] ?? "").replace(/^0+(?=\d)/, "");
  const fraction = parts[1];
  if (fraction === undefined) return whole;
  if (fraction.length === 3) return `${whole}.${fraction}`;
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

/** Every number in a text, in one spelling, in order. */
export function numbersIn(text: string): string[] {
  return (asciiDigits(text).match(/\d+(?:[.,٫٬]\d+)*/g) ?? []).map(canonical);
}

/** The numbers of a text that none of the sources holds. */
export function unknownNumbers(
  text: string,
  known: ReadonlySet<string>,
): string[] {
  return [...new Set(numbersIn(text))].filter((number) => !known.has(number));
}

/** Whether two texts name the same numbers, as often, in any order. */
export function sameNumbers(before: string, after: string): boolean {
  const sorted = (text: string) => numbersIn(text).sort().join(" ");
  return sorted(before) === sorted(after);
}

/** Whether two texts link to the same addresses. */
export function sameLinks(before: string, after: string): boolean {
  const links = (text: string) =>
    (text.match(/\bhttps?:\/\/[^\s)>\]]+/g) ?? []).sort().join(" ");
  return links(before) === links(after);
}
