import {
  addDecimal,
  compareDecimal,
  decimalPlaces,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { HTTPException } from "hono/http-exception";

// The one place order amounts are worked out. The page, the PDF, the export,
// the revision snapshots, the spend figures and the approval check all read
// what this file returns, so they can never disagree. Exact decimals only.
//
// - A line is quantity x unit price plus its setup charge, rounded once to
//   the currency's smallest unit, so the printed lines add up to the printed
//   total.
// - A line closed short counts what arrived, not what was ordered; with
//   nothing received it costs nothing, setup included.

/** What amounts are stored with: numeric(18, 4). */
export const AMOUNT_SCALE = 4;
/** Below what numeric(18, 4) holds, so a sum can't overflow the column. */
const MAX_AMOUNT = "100000000000";

/** Decimal places of the currency's smallest unit: 2 for USD, 0 for JPY. */
export function currencyDigits(currency: string): number {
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

export type AmountLine = {
  quantity: string;
  receivedQuantity: string;
  shortClosedAt: Date | null;
  unitPrice: string;
  setupPrice: string;
};

/** What the line will be paid for: what arrived, once it is closed short. */
export function billableQuantity(line: AmountLine): string {
  return roundDecimal(
    line.shortClosedAt ? line.receivedQuantity : line.quantity,
  );
}

export function lineAmount(line: AmountLine, currency: string): string {
  const quantity = billableQuantity(line);
  if (compareDecimal(quantity, "0") === 0) return "0";
  return roundDecimal(
    addDecimal(
      multiplyDecimal(quantity, line.unitPrice, 12),
      line.setupPrice,
      12,
    ),
    currencyDigits(currency),
  );
}

export type OrderTotals = {
  /** One amount per line, in the order given. */
  lineAmounts: string[];
  subtotal: string;
  shippingCost: string;
  taxAmount: string;
  total: string;
};

export function orderTotals(input: {
  currency: string;
  lines: readonly AmountLine[];
  shippingCost: string;
  taxAmount: string;
}): OrderTotals {
  const lineAmounts = input.lines.map((line) =>
    lineAmount(line, input.currency),
  );
  const subtotal = lineAmounts.reduce(
    (sum, amount) => addDecimal(sum, amount, AMOUNT_SCALE),
    "0",
  );
  const shippingCost = roundDecimal(input.shippingCost, AMOUNT_SCALE);
  const taxAmount = roundDecimal(input.taxAmount, AMOUNT_SCALE);
  const total = addDecimal(
    addDecimal(subtotal, shippingCost, AMOUNT_SCALE),
    taxAmount,
    AMOUNT_SCALE,
  );
  if (compareDecimal(total, MAX_AMOUNT) >= 0) {
    throw new HTTPException(400, {
      message: "The order's total is too large",
    });
  }
  return { lineAmounts, subtotal, shippingCost, taxAmount, total };
}

/** A typed amount in the currency: refused, not rounded, when too precise. */
export function currencyAmount(
  value: string,
  currency: string,
  field: string,
): string {
  const digits = currencyDigits(currency);
  if (decimalPlaces(value) > digits) {
    throw new HTTPException(400, {
      message: `${field}: an amount in ${currency} has at most ${digits} decimal places`,
    });
  }
  return roundDecimal(value, AMOUNT_SCALE);
}

/**
 * An amount as printed on paper and in mail: "$1,234.50". Unit prices may
 * show more decimals than the currency has, when they have them.
 */
export function printedAmount(
  value: string,
  currency: string,
  locale: string,
  decimals?: number,
): string {
  const digits = currencyDigits(currency);
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: Math.max(digits, decimals ?? digits),
      // A decimal string is read exactly, not as a float.
    }).format(value as unknown as number);
  } catch {
    return `${value} ${currency}`;
  }
}
