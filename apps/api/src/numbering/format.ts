// Pure formatting for readable record numbers (QI-0042, MO-2026-0007).
//
// Rules (stricter than a plain counter):
// - Date tokens are filled in the workspace time zone at one instant, so a
//   prefix and a suffix never straddle midnight.
// - With {ww} and no {mm} or {dd}, the year tokens are the ISO week's year,
//   so the days around New Year do not print the wrong year.
// - The counter is padded to at least `padding` digits and never cut: a
//   number longer than the padding is kept whole.
// - Counters never reset by period; a date token only changes the text.

export const SEQUENCE_TOKENS = [
  "{yyyy}",
  "{yy}",
  "{mm}",
  "{ww}",
  "{dd}",
  "{site}",
] as const;

export const MAX_TEMPLATE_LENGTH = 32;
export const MIN_PADDING = 1;
export const MAX_PADDING = 12;
/** As many digits as the padding allows. A counter never goes back, so a
 * mistyped one past what the database counts would stop the module. */
export const MAX_COUNTER = 999_999_999_999;

const TOKEN_PATTERN = /\{[^{}]*\}/g;
// Text a template may hold besides tokens: no braces, no control characters.
const TEMPLATE_TEXT = /^[^{}\p{Cc}]*$/u;

export type SequenceFormat = {
  prefix: string;
  suffix: string;
  padding: number;
};

export type FormatContext = {
  /** The instant the number is taken; defaults to now. */
  at?: Date;
  /** IANA time zone of the workspace; unknown zones fall back to UTC. */
  timeZone?: string;
  /** Code of the record's site, for {site}; empty when the record has none. */
  siteCode?: string | null;
};

type DateParts = { year: number; month: number; day: number };

function safeTimeZone(timeZone: string | undefined): string {
  if (!timeZone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

/** The calendar date of `at` in `timeZone`. */
export function zonedDateParts(at: Date, timeZone?: string): DateParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTimeZone(timeZone),
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(at);
  const value = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? Number.NaN);
  return { year: value("year"), month: value("month"), day: value("day") };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * ISO 8601 week: weeks start on Monday and week 1 holds the year's first
 * Thursday, so up to three days at either end of a year belong to a week of
 * the neighbouring year (Friday 1 January 2027 is week 53 of 2026).
 */
export function isoWeek({ year, month, day }: DateParts): {
  week: number;
  year: number;
} {
  const date = Date.UTC(year, month - 1, day);
  const mondayBased = (new Date(date).getUTCDay() + 6) % 7;
  const thursday = new Date(date + (3 - mondayBased) * DAY_MS);
  const weekYear = thursday.getUTCFullYear();
  const dayOfYear = Math.floor(
    (thursday.getTime() - Date.UTC(weekYear, 0, 1)) / DAY_MS,
  );
  return { week: Math.floor(dayOfYear / 7) + 1, year: weekYear };
}

/** Whether {yyyy} and {yy} mean the week's year in this format. */
export function yearFollowsWeek(format: string): boolean {
  return (
    format.includes("{ww}") &&
    !format.includes("{mm}") &&
    !format.includes("{dd}")
  );
}

const two = (value: number) => String(value).padStart(2, "0");

function fillTokens(
  template: string,
  parts: DateParts,
  week: { week: number; year: number },
  tokenYear: number,
  siteCode: string,
): string {
  if (!template.includes("{")) return template;
  return template
    .replaceAll("{yyyy}", String(tokenYear))
    .replaceAll("{yy}", String(tokenYear).slice(-2))
    .replaceAll("{mm}", two(parts.month))
    .replaceAll("{ww}", two(week.week))
    .replaceAll("{dd}", two(parts.day))
    .replaceAll("{site}", siteCode);
}

/** The counter padded to `padding` digits, never cut. */
export function padCounter(value: number, padding: number): string {
  return String(value).padStart(padding, "0");
}

/** The readable number for counter `value`. */
export function formatSequenceNumber(
  format: SequenceFormat,
  value: number,
  context: FormatContext = {},
): string {
  const at = context.at ?? new Date();
  const parts = zonedDateParts(at, context.timeZone);
  const week = isoWeek(parts);
  const whole = `${format.prefix}${format.suffix}`;
  const tokenYear = yearFollowsWeek(whole) ? week.year : parts.year;
  const siteCode = context.siteCode ?? "";
  return `${fillTokens(format.prefix, parts, week, tokenYear, siteCode)}${padCounter(
    value,
    format.padding,
  )}${fillTokens(format.suffix, parts, week, tokenYear, siteCode)}`;
}

/** Why a prefix or suffix is refused, or null when it is fine. */
export function templateProblem(template: string): string | null {
  if (template.length > MAX_TEMPLATE_LENGTH) {
    return `At most ${MAX_TEMPLATE_LENGTH} characters`;
  }
  const withoutTokens = template.replace(TOKEN_PATTERN, (token) =>
    (SEQUENCE_TOKENS as readonly string[]).includes(token) ? "" : token,
  );
  if (!TEMPLATE_TEXT.test(withoutTokens)) {
    return `Unknown token or brace; use ${SEQUENCE_TOKENS.join(", ")}`;
  }
  return null;
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function templatePattern(template: string): string {
  let out = "";
  let last = 0;
  for (const match of template.matchAll(TOKEN_PATTERN)) {
    out += escapeRegExp(template.slice(last, match.index));
    const token = match[0];
    out +=
      token === "{yyyy}"
        ? "\\d{4}"
        : token === "{site}"
          ? "[^\\s]*?"
          : token === "{yy}" ||
              token === "{mm}" ||
              token === "{ww}" ||
              token === "{dd}"
            ? "\\d{2}"
            : escapeRegExp(token);
    last = (match.index ?? 0) + token.length;
  }
  return out + escapeRegExp(template.slice(last));
}

/**
 * The counter inside a number someone typed (or imported, or sent through
 * the API), when it has this sequence's shape: the prefix and suffix with
 * any dates, and at least `padding` digits between them. Null otherwise.
 * Letter case is ignored, as the apps' unique indexes ignore it.
 */
export function counterOfNumber(
  format: SequenceFormat,
  number: string,
): number | null {
  const pattern = new RegExp(
    `^${templatePattern(format.prefix)}(\\d{${format.padding},})${templatePattern(format.suffix)}$`,
    "iu",
  );
  const match = pattern.exec(number.trim());
  if (!match?.[1]) return null;
  const value = Number(match[1]);
  return Number.isSafeInteger(value) ? value : null;
}
