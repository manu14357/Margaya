import { useTranslation } from "react-i18next";

/**
 * Decimal text in the reader's number format, without losing a digit:
 * "1234.5" reads "1,234.5 kg". The minus sign is a real minus.
 */
export function formatQuantity(
  value: string,
  locale: string,
  unitCode?: string | null,
): string {
  const negative = value.startsWith("-");
  const [whole = "0", fraction = ""] = value.replace(/^-/, "").split(".");
  const places = fraction.replace(/0+$/, "").length;
  const number = new Intl.NumberFormat(locale, {
    minimumFractionDigits: Math.min(places, 6),
    maximumFractionDigits: Math.min(places, 6),
  }).format(
    // A string keeps every digit where the browser reads decimal text.
    `${whole}.${fraction || "0"}` as unknown as number,
  );
  const signed = negative && /[1-9]/.test(value) ? `−${number}` : number;
  return unitCode ? `${signed} ${unitCode}` : signed;
}

export function useFormatQuantity() {
  const { i18n } = useTranslation();
  return (value: string, unitCode?: string | null) =>
    formatQuantity(value, i18n.language, unitCode);
}

/** Text a quantity field may send: decimal, above zero unless `zero`. */
export function isQuantity(value: string, zero = false): boolean {
  return /^\d{1,12}(\.\d{1,6})?$/.test(value) && (zero || /[1-9]/.test(value));
}
