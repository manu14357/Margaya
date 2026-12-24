// The model only words numbers that code worked out. After an answer is
// written, every number in it is looked up in what the model was given, and
// the ones that are not there are named to the person reading.

const NUMBER = /\d+(?:[.,'’\u00a0\u202f ]\d+)*/g;
const SPACES = /[\s'’\u00a0\u202f]/g;

/** The ways "1,200.50", "1.200,50", "1 200" or "12.5" may be read. */
function readings(token: string): string[] {
  const compact = token.replace(SPACES, "");
  const plain = (text: string) => {
    const value = Number(text);
    return Number.isFinite(value) ? [String(value)] : [];
  };
  return [
    ...plain(compact),
    ...plain(compact.replace(/,/g, "")),
    ...plain(compact.replace(/\./g, "").replace(",", ".")),
    ...plain(compact.replace(",", ".")),
    ...plain(compact.replace(/[.,]/g, "")),
  ];
}

/** Any script's digits as ASCII ones: an Arabic or Hindi answer may use them. */
const asciiDigits = (text: string) =>
  text.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) as number;
    if (code < 0x80) return digit;
    // The ten digits of a script sit in one run that starts at its zero.
    let zero = code;
    while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) {
      zero--;
    }
    return String(code - zero);
  });

const tokensOf = (text: string) =>
  asciiDigits(text).replace(/٫/g, ".").replace(/٬/g, ",").match(NUMBER) ?? [];

/**
 * Numbers of the answer that its facts do not hold, in reading order. A
 * date counts as given however it is written; list markers are left out.
 */
export function numbersNotIn(answer: string, facts: string): string[] {
  const known = new Set<string>();
  for (const token of tokensOf(facts)) {
    // "2026-12-25 08:02" holds a 25 and an 08, not a 2508.
    for (const part of [token, ...token.split(/[\s\u00a0\u202f]/)]) {
      for (const reading of readings(part)) known.add(reading);
    }
  }
  for (const [, year = ""] of facts.matchAll(/(\d{4})-\d{2}-\d{2}/g)) {
    known.add(String(Number(year.slice(2))));
  }
  const prose = answer.replace(/^\s*\d{1,2}[.)]\s/gm, "");
  const missing = new Set<string>();
  for (const token of tokensOf(prose)) {
    if (readings(token).some((reading) => known.has(reading))) continue;
    // "12 200" may be two numbers side by side, "08.03.2027" is a date.
    const parts = token.split(
      /^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(token) ? "." : /[\s\u00a0\u202f]/,
    );
    if (
      parts.length > 1 &&
      parts.every((part) => readings(part).some((value) => known.has(value)))
    ) {
      continue;
    }
    missing.add(token);
  }
  return [...missing].slice(0, 10);
}
