import { usesDecimalComma } from "../typed-decimal";

/** A number as text that `typedNumber` reads back as the same number. */
export function numberText(
  value: number,
  locale: string = document.documentElement.lang,
): string {
  return usesDecimalComma(locale)
    ? String(value).replace(".", ",")
    : String(value);
}

/**
 * A number as people type or paste it: "1,000", "1.234,50", "€ 12,5", "45 %".
 * With both marks the last one is the decimal mark. A single mark before
 * exactly three digits groups thousands, unless the app's language writes its
 * decimals with it. Null when it isn't one number.
 */
export function typedNumber(
  text: string,
  locale: string = document.documentElement.lang,
): number | null {
  const plain = text
    .replace(/[\s\u00a0\u202f'’]/g, "")
    .replace(/^([+-]?)\p{Sc}/u, "$1")
    .replace(/(?:\p{Sc}|%)$/u, "");
  if (!/^[+-]?(?:\d[\d.,]*|[.,]\d+)(?:e[+-]?\d+)?$/i.test(plain)) return null;
  const comma = usesDecimalComma(locale);
  const marks = new Set(plain.match(/[.,]/g));
  let decimal: string | null = null;
  if (marks.size === 2) {
    decimal = plain.lastIndexOf(",") > plain.lastIndexOf(".") ? "," : ".";
  } else if (marks.size === 1) {
    const [mark] = marks;
    const grouped = /^[+-]?[1-9]\d{0,2}(?:[.,]\d{3})+$/.test(plain);
    const repeated =
      plain.indexOf(mark ?? "") !== plain.lastIndexOf(mark ?? "");
    if (repeated && !grouped) return null;
    decimal =
      repeated || (grouped && mark !== (comma ? "," : "."))
        ? null
        : (mark ?? null);
  }
  const group = decimal === "," ? "." : ",";
  const digits =
    decimal === null
      ? plain.replace(/[.,]/g, "")
      : plain.replaceAll(group, "").replace(decimal, ".");
  const number = Number(digits);
  return Number.isFinite(number) ? number : null;
}
