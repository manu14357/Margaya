/** Whether the locale writes a comma before the decimals ("2,5"). */
export function usesDecimalComma(locale: string): boolean {
  try {
    return new Intl.NumberFormat(locale || undefined)
      .formatToParts(1.1)
      .some((part) => part.type === "decimal" && part.value === ",");
  } catch {
    return false;
  }
}

/**
 * A typed number as the API takes it: trimmed, with a dot before the
 * decimals, so "2,5" works on every keyboard. Where the app's language writes
 * a decimal point, "1,000" may mean a thousand; it stays as typed and is
 * refused rather than saved as 1.
 */
export function typedDecimal(
  text: string,
  locale: string = document.documentElement.lang,
): string {
  const value = text.trim();
  if (!/^-?\d*,\d+$/.test(value)) return value;
  if (/^-?[1-9]\d{0,2},\d{3}$/.test(value) && !usesDecimalComma(locale)) {
    return value;
  }
  return value.replace(",", ".");
}
