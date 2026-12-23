import {
  addDecimal,
  compareDecimal,
  isDecimalString,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import type { DocumentAnswer } from "./reading";

/** Rounding per line may add up to this much on a document. */
const TOLERANCE = "0.05";

const near = (a: string, b: string) =>
  compareDecimal(addDecimal(a, TOLERANCE), b) >= 0 &&
  compareDecimal(addDecimal(b, TOLERANCE), a) >= 0;

/**
 * Many bills name one tax rate at the bottom and none on their rows. When
 * exactly one of the workspace's rates turns the printed subtotal into the
 * printed tax, that is the rows' rate; otherwise none is assumed.
 */
export function impliedTaxRate(
  answer: Pick<DocumentAnswer, "fields" | "lines">,
  rates: readonly string[],
): string | null {
  const value = (key: string) =>
    answer.fields.find((field) => field.key === key)?.value ?? null;
  const [subtotal, tax] = [value("subtotal"), value("tax_total")];
  if (!subtotal || !tax || !isDecimalString(subtotal)) return null;
  if (compareDecimal(tax, "0") === 0) return null;
  if (
    answer.lines.some((line) =>
      line.cells.some((cell) => cell.key === "tax_percent" && cell.value),
    )
  ) {
    return null;
  }
  const fits = [...new Set(rates)].filter((rate) =>
    near(
      roundDecimal(multiplyDecimal(multiplyDecimal(subtotal, rate), "0.01"), 2),
      tax,
    ),
  );
  return fits.length === 1 ? (fits[0] ?? null) : null;
}
