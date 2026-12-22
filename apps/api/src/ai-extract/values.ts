import { compareDecimal, isDecimalString } from "@margaya/apps";
import { isValidDateString } from "../utils/calendar-date";

// Turning what is printed into values. The model only copies the text; what
// it means is worked out here, and what can be read two ways stays empty.

export type ValueType =
  | "text"
  | "date"
  | "number"
  | "percent"
  | "days"
  | "currency";
export type DateOrder = "dmy" | "mdy" | "ymd" | "unknown";
export type DecimalMark = "." | "," | "unknown";
export type Conventions = { dateOrder: DateOrder; decimalMark: DecimalMark };

/** Why a printed text gave no value. */
export type ValueProblem = "unreadable" | "ambiguous";
export type ParsedValue =
  | { value: string; problem: null }
  | { value: null; problem: ValueProblem };

const MAX_TEXT = 1000;
const UNREADABLE: ParsedValue = { value: null, problem: "unreadable" };
const AMBIGUOUS: ParsedValue = { value: null, problem: "ambiguous" };
const ok = (value: string): ParsedValue => ({ value, problem: null });

/** Digits of any script as 0-9; full-width forms as plain ones. */
export function plainDigits(text: string): string {
  return text.normalize("NFKC").replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    if (code < 128) return digit;
    let zero = code;
    // Every script's ten digits stand in one row that starts at its zero.
    while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) {
      zero -= 1;
    }
    return String(code - zero);
  });
}

/** A number as printed, "1.234,50 €" or "(12.00)", as a plain decimal. */
export function parseNumber(
  printed: string,
  decimalMark: DecimalMark,
): ParsedValue {
  const text = plainDigits(printed)
    .replace(/٫/g, ".")
    .replace(/[٬'’`\s]/g, "")
    .replace(/[−–]/g, "-");
  const match = /^([^\d.,]*)((?:\d|[.,](?=\d))[\d.,]*)([^\d]*)$/.exec(text);
  if (!match) return UNREADABLE;
  const [, before = "", rawBody = "", after = ""] = match;
  const body = rawBody.replace(/[.,]+$/, "");
  const negative =
    before.includes("-") ||
    /^-/.test(after) ||
    (before.includes("(") && after.includes(")")) ||
    /^cr\b/i.test(after);
  const marks = [...body].filter((char) => char === "." || char === ",");
  const last = marks.at(-1);
  let decimal: string | null = null;
  if (last) {
    const mixed = marks.some((mark) => mark !== last);
    const count = marks.filter((mark) => mark === last).length;
    if (mixed) {
      if (count > 1) return UNREADABLE;
      decimal = last;
    } else if (count === 1) {
      const [whole = "", part = ""] = body.split(last);
      if (part.length !== 3 || whole === "0" || whole === "") decimal = last;
      // "1,250" is a thousand or one and a quarter: only the document says.
      else if (decimalMark === "unknown") return AMBIGUOUS;
      else decimal = decimalMark === last ? last : null;
    }
  }
  const digits = [...body]
    .map((char) =>
      char === "." || char === "," ? (char === decimal ? "." : "") : char,
    )
    .join("");
  const [whole = "", part = ""] = digits.split(".");
  if (whole.length > 14 || part.length > 9) return UNREADABLE;
  const kept = part.replace(/0+$/, "");
  const value = `${whole.replace(/^0+(?=\d)/, "") || "0"}${kept ? `.${kept}` : ""}`;
  return ok(negative && value !== "0" ? `-${value}` : value);
}

// The languages the app is translated into; month names come from them.
const MONTH_LANGUAGES = [
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "nl",
  "pl",
  "cs",
  "sv",
  "nb",
  "da",
  "fi",
  "tr",
  "uk",
  "ru",
  "el",
  "hu",
  "ro",
  "hi",
  "vi",
  "id",
  "az",
  "mk",
];

let monthNames: Map<string, number | null> | null = null;

const wordKey = (word: string) =>
  word
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/\./g, "")
    .toLowerCase();

function months(): Map<string, number | null> {
  if (monthNames) return monthNames;
  const names = new Map<string, number | null>();
  const add = (name: string, month: number) => {
    const key = wordKey(name);
    if (key.length < 3 || /\d/.test(key)) return;
    const known = names.get(key);
    // A name that is another month elsewhere decides nothing.
    names.set(key, known !== undefined && known !== month ? null : month);
  };
  for (const language of MONTH_LANGUAGES) {
    for (const style of ["long", "short"] as const) {
      const alone = new Intl.DateTimeFormat(language, {
        month: style,
        timeZone: "UTC",
      });
      const inDate = new Intl.DateTimeFormat(language, {
        day: "numeric",
        month: style,
        year: "numeric",
        timeZone: "UTC",
      });
      for (let month = 1; month <= 12; month += 1) {
        const date = new Date(Date.UTC(2024, month - 1, 15));
        add(alone.format(date), month);
        const part = inDate
          .formatToParts(date)
          .find(({ type }) => type === "month");
        if (part) add(part.value, month);
      }
    }
  }
  names.set("sept", 9);
  monthNames = names;
  return names;
}

const fullYear = (year: string) =>
  year.length === 2 ? 2000 + Number(year) : Number(year);

function dayText(year: number, month: number, day: number): ParsedValue {
  const value = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return isValidDateString(value) && year >= 1990 && year < 2100
    ? ok(value)
    : UNREADABLE;
}

/** A printed date as YYYY-MM-DD. */
export function parseDate(printed: string, order: DateOrder): ParsedValue {
  const text = plainDigits(printed).trim();
  const word = text
    .match(/[\p{L}\p{M}.]{3,}/gu)
    ?.map((part) => months().get(wordKey(part)))
    .find((month) => typeof month === "number");
  if (word) {
    const numbers = text.match(/\d+/g) ?? [];
    const [first, second] = numbers;
    if (!first || !second) return UNREADABLE;
    return first.length === 4
      ? dayText(Number(first), word, Number(second))
      : dayText(fullYear(second), word, Number(first));
  }
  const match =
    /(?<!\d)(\d{1,4})\s*[./\-年년]\s*(\d{1,2})\s*[./\-月월]\s*(\d{4}|\d{1,2})(?!\d)/.exec(
      text,
    );
  if (!match) {
    const compact = /^(20\d{2})(\d{2})(\d{2})$/.exec(text);
    return compact
      ? dayText(Number(compact[1]), Number(compact[2]), Number(compact[3]))
      : UNREADABLE;
  }
  const [, a = "", b = "", c = ""] = match;
  if (a.length === 4) return dayText(Number(a), Number(b), Number(c));
  if (a.length > 2) return UNREADABLE;
  if (c.length !== 4 && order === "ymd") {
    return dayText(fullYear(a), Number(b), Number(c));
  }
  const [first, second] = [Number(a), Number(b)];
  const year = fullYear(c);
  if (first > 12) return dayText(year, second, first);
  if (second > 12) return dayText(year, first, second);
  if (first === second || order === "dmy") return dayText(year, second, first);
  if (order === "mdy") return dayText(year, first, second);
  return AMBIGUOUS;
}

const CURRENCY_SIGNS: Record<string, string> = {
  "€": "EUR",
  "£": "GBP",
  "₹": "INR",
  "₩": "KRW",
  "₺": "TRY",
  "₽": "RUB",
  "₴": "UAH",
  "₫": "VND",
  "฿": "THB",
  "₪": "ILS",
  zł: "PLN",
  Kč: "CZK",
  Ft: "HUF",
  US$: "USD",
  CA$: "CAD",
  C$: "CAD",
  AU$: "AUD",
  A$: "AUD",
  NZ$: "NZD",
  HK$: "HKD",
  S$: "SGD",
  R$: "BRL",
};

/** A currency's ISO code. "$", "¥" and "kr" are several, so none. */
export function parseCurrency(printed: string): ParsedValue {
  const text = printed.normalize("NFC").trim();
  const known = new Set(Intl.supportedValuesOf("currency"));
  const code = text
    .match(/(?<!\p{L})[A-Z]{3}(?!\p{L})/gu)
    ?.find((part) => known.has(part));
  if (code) return ok(code);
  // Longest first: "US$" before "$".
  for (const sign of Object.keys(CURRENCY_SIGNS).sort(
    (a, b) => b.length - a.length,
  )) {
    if (text.includes(sign)) return ok(CURRENCY_SIGNS[sign] as string);
  }
  return /[$¥]|kr/i.test(text) ? AMBIGUOUS : UNREADABLE;
}

const WEEKS =
  /week|wk|woche|semaine|settiman|semana|weken|veck|uke|uge|viikko|tydz|tyd|hafta|həftə|нед|тиж|εβδομ|het|săpt|sapt|सप्ताह|tuần|minggu|周|週|주/i;
const MONTHS =
  /month|monat|mois|mes[ei]|mês|maand|manad|måned|kuukau|miesi|mesic|měsíc|ay\b|месе|меся|міся|μήν|hónap|lun[ai]|महीन|tháng|bulan|月|개월/i;
const WORKING =
  /work|business|arbeits|werk|ouvr|ouvré|lavorativ|hábil|habil|útei|utei|robocz|pracovn/i;

/** A lead time as whole calendar days; the longer end of a range. */
export function parseDays(printed: string): ParsedValue {
  const text = plainDigits(printed).trim();
  const numbers = text.match(/\d+(?:[.,]\d+)?/g);
  if (!numbers || numbers.length > 2) return UNREADABLE;
  const most = Math.max(
    ...numbers.map((part) => Number(part.replace(",", "."))),
  );
  const factor = WEEKS.test(text)
    ? 7
    : MONTHS.test(text)
      ? 30
      : WORKING.test(text)
        ? 7 / 5
        : 1;
  const days = Math.ceil(most * factor);
  return days <= 3650 ? ok(String(days)) : UNREADABLE;
}

export function parseValue(
  type: ValueType,
  printed: string,
  conventions: Conventions,
): ParsedValue {
  switch (type) {
    case "text":
      return ok(printed.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT));
    case "date":
      return parseDate(printed, conventions.dateOrder);
    case "number":
      return parseNumber(printed, conventions.decimalMark);
    case "percent": {
      const parsed = parseNumber(printed, conventions.decimalMark);
      if (parsed.value === null) return parsed;
      return compareDecimal(parsed.value, "0") >= 0 &&
        compareDecimal(parsed.value, "100") <= 0
        ? parsed
        : UNREADABLE;
    }
    case "currency":
      return parseCurrency(printed);
    case "days":
      return parseDays(printed);
  }
}

/** Whether a reviewed value has the shape its type asks for. */
export function isValueOf(type: ValueType, value: string): boolean {
  switch (type) {
    case "text":
      return value.length <= MAX_TEXT;
    case "date":
      return isValidDateString(value);
    case "currency":
      return /^[A-Z]{3}$/.test(value);
    case "days":
      return /^\d{1,4}$/.test(value);
    default:
      return isDecimalString(value) && value.length <= 40;
  }
}
