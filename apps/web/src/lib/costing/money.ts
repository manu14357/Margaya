// Money on the Costing screens. The API keeps integer minor units of the
// workspace currency; these helpers show them and read them back, using
// the currency's own number of decimals (JPY has none, BHD has three).

/** Decimals the currency uses, from the platform's currency data. */
export function currencyDecimals(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/** "$1,234.50" for 123450 USD, in the reader's locale. */
export function formatMoney(
  minor: number,
  currency: string,
  locale?: string,
): string {
  const decimals = currencyDecimals(currency);
  const major = minor / 10 ** decimals;
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return `${major.toFixed(decimals)} ${currency}`;
  }
}

/**
 * Reads a typed amount ("1234.5", "1,234.50", "12") into minor units, or
 * null when it isn't a non-negative amount with at most the currency's
 * decimals. A comma followed by exactly the currency's decimals at the end
 * is read as the decimal mark ("12,50" in many locales).
 */
export function parseMoneyInput(raw: string, currency: string): number | null {
  const decimals = currencyDecimals(currency);
  let text = raw.trim().replace(/[\s\u00a0']/g, "");
  if (!text) return null;
  const commaDecimal =
    decimals > 0 &&
    !text.includes(".") &&
    /^\d+,\d+$/.test(text) &&
    text.length - text.indexOf(",") - 1 <= decimals;
  text = commaDecimal ? text.replace(",", ".") : text.replace(/,/g, "");
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) return null;
  const whole = match[1] ?? "0";
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  const minor =
    Number(whole) * 10 ** decimals +
    Number(fraction.padEnd(decimals, "0") || "0");
  return Number.isSafeInteger(minor) ? minor : null;
}

/** The input text for an amount: "1234.50" for 123450 USD. */
export function moneyInputValue(minor: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  return (minor / 10 ** decimals).toFixed(decimals);
}

/** Hours with one decimal: "12.5". */
export function formatHours(seconds: number, locale?: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(seconds / 3600);
}

/** Share of a budget used, as a whole percentage, or null without one. */
export function budgetUsedPercent(
  actualMinor: number,
  budgetMinor: number | null | undefined,
): number | null {
  if (budgetMinor === null || budgetMinor === undefined || budgetMinor <= 0) {
    return null;
  }
  return Math.round((actualMinor / budgetMinor) * 100);
}

/** Today in the browser's zone, as YYYY-MM-DD. */
export function todayIso(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}
