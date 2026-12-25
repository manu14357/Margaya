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

const DOTTED_DAY = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/;

/**
 * Every number in a text, in one spelling, in order. A day is its three
 * numbers however it is written: "24.12.2026" like "2026-12-24".
 */
export function numbersIn(text: string): string[] {
  return (asciiDigits(text).match(/\d+(?:[.,٫٬]\d+)*/g) ?? []).flatMap(
    (raw) => {
      const [, day, month, year] = DOTTED_DAY.exec(raw) ?? [];
      if (!day || !month || !year || Number(day) > 31 || Number(month) > 12) {
        return [canonical(raw)];
      }
      return [day, month, year.length === 2 ? `20${year}` : year].map(
        canonical,
      );
    },
  );
}

/** "1 026" and "1'026" as one number, when a source holds that number. */
const ungrouped = (text: string, known: ReadonlySet<string>) =>
  asciiDigits(text).replace(
    /(?<![\d.,])\d{1,3}(?:[ \u00a0\u202f'’]\d{3})+(?!\d)/g,
    (grouped) => {
      const whole = grouped.replace(/\D/g, "");
      return known.has(whole) ? whole : grouped;
    },
  );

/**
 * The numbers of a text that none of the sources holds. "1,026" may be a
 * thousand and more or one and a bit: it is known when either is.
 */
export function unknownNumbers(
  text: string,
  known: ReadonlySet<string>,
): string[] {
  return [...new Set(numbersIn(ungrouped(text, known)))].filter(
    (number) =>
      !known.has(number) &&
      !(/^\d{1,3}\.\d{3}$/.test(number) && known.has(number.replace(".", ""))),
  );
}

/** Minutes as the page shows them beside the text: "17 h 6 min". */
export function duration(minutes: number): string {
  const whole = Math.round(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return [hours ? `${hours} h` : "", rest || !hours ? `${rest} min` : ""]
    .filter(Boolean)
    .join(" ");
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
