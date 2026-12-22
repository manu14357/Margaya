import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import type { SupplierBillLineProblem } from "../../database/schema";

// The arithmetic of supplier bills, as plain functions: line amounts, totals
// per tax code, the three-way match of one line, the purchase price variance
// and the tie-out of one order line. Amounts are decimal text in the
// document's currency; each line is rounded to the currency before it is
// added, and tax is rounded once per code, on that code's sum.

const PRICE_SCALE = 6;

export const negate = (value: string) => multiplyDecimal(value, "-1");
const percentOf = (value: string, percent: string, scale = PRICE_SCALE) =>
  multiplyDecimal(multiplyDecimal(value, percent, 12), "0.01", scale);

export function billLineAmount(
  line: { quantity: string; unitPrice: string },
  digits: number,
): string {
  return roundDecimal(
    multiplyDecimal(line.quantity, line.unitPrice, 12),
    digits,
  );
}

export type BillTaxLine = { taxCodeId: string | null; taxRate: string | null };
export type BillTaxTotal = {
  taxCodeId: string;
  taxRate: string;
  base: string;
  tax: string;
};

/**
 * Totals of a bill: the sum of the rounded line amounts, the tax of each
 * code (one row per code and rate) and the grand total. A line without a
 * code carries no tax.
 */
export function billTotals(
  lines: readonly (BillTaxLine & { amount: string })[],
  digits: number,
): {
  subtotal: string;
  taxTotal: string;
  total: string;
  taxes: BillTaxTotal[];
} {
  let subtotal = "0";
  const groups = new Map<string, BillTaxTotal>();
  for (const line of lines) {
    subtotal = addDecimal(subtotal, line.amount);
    if (!line.taxCodeId || line.taxRate === null) continue;
    const key = `${line.taxCodeId}|${roundDecimal(line.taxRate, 3)}`;
    const group = groups.get(key) ?? {
      taxCodeId: line.taxCodeId,
      taxRate: line.taxRate,
      base: "0",
      tax: "0",
    };
    group.base = addDecimal(group.base, line.amount);
    groups.set(key, group);
  }
  let taxTotal = "0";
  const taxes = [...groups.values()].map((group) => {
    const tax = roundDecimal(percentOf(group.base, group.taxRate, 12), digits);
    taxTotal = addDecimal(taxTotal, tax);
    return { ...group, tax };
  });
  return { subtotal, taxTotal, total: addDecimal(subtotal, taxTotal), taxes };
}

/**
 * The price goods came in at: receipt prices weighted by the quantity of
 * each receipt line, in the purchase unit. No receipt price: the order's.
 */
export function weightedReceiptPrice(
  receipts: readonly { quantity: string; unitPrice: string }[],
  orderPrice: string,
): string {
  let quantity = "0";
  let value = "0";
  for (const receipt of receipts) {
    if (compareDecimal(receipt.quantity, "0") <= 0) continue;
    quantity = addDecimal(quantity, receipt.quantity);
    value = addDecimal(
      value,
      multiplyDecimal(receipt.quantity, receipt.unitPrice, 12),
      12,
    );
  }
  if (compareDecimal(quantity, "0") <= 0)
    return roundDecimal(orderPrice, PRICE_SCALE);
  return divideDecimal(value, quantity, PRICE_SCALE);
}

export type LineMatchInput = {
  /** This line, in the order line's purchase unit. */
  quantity: string;
  unitPrice: string;
  /** The order line. */
  ordered: string;
  received: string;
  orderPrice: string;
  /** On other bills that count (matched and approved), same unit. */
  billedElsewhere: string;
  receiptPrice: string;
  /** The receipt the line names was voided, or is another order's. */
  receiptProblem?: "receipt_voided" | "receipt_other_order" | null;
  pricePct: string;
  quantityPct: string;
  digits: number;
};

export type LineMatch = {
  problems: SupplierBillLineProblem[];
  /** What the received units are billed above (or below) their receipt. */
  priceVariance: string;
  receiptPrice: string;
};

/**
 * The three-way match of one line: what was ordered, what came in and what
 * the supplier bills. A problem is raised when the bill, with the other
 * bills of the line, asks for more than was received (plus the quantity
 * tolerance), or when its price is further from the receipt price than the
 * price tolerance. The variance counts only units that were received and
 * not billed before.
 */
export function matchLine(input: LineMatchInput): LineMatch {
  const problems: SupplierBillLineProblem[] = [];
  if (input.receiptProblem) problems.push({ code: input.receiptProblem });
  const allowed = addDecimal(
    input.received,
    percentOf(input.received, input.quantityPct),
  );
  const asked = addDecimal(input.billedElsewhere, input.quantity);
  if (compareDecimal(input.received, "0") <= 0) {
    problems.push({ code: "not_received" });
  } else if (compareDecimal(asked, allowed) > 0) {
    problems.push({
      code: "quantity_over_received",
      values: {
        billed: roundDecimal(asked),
        received: roundDecimal(input.received),
      },
    });
  }
  const gap = addDecimal(
    input.unitPrice,
    negate(input.receiptPrice),
    PRICE_SCALE,
  );
  const limit = percentOf(input.receiptPrice, input.pricePct);
  const absGap = compareDecimal(gap, "0") < 0 ? negate(gap) : gap;
  if (compareDecimal(absGap, limit, PRICE_SCALE) > 0) {
    problems.push({
      code:
        compareDecimal(gap, "0") > 0
          ? "price_above_receipt"
          : "price_below_receipt",
      values: {
        billPrice: roundDecimal(input.unitPrice, PRICE_SCALE),
        receiptPrice: roundDecimal(input.receiptPrice, PRICE_SCALE),
      },
    });
  }
  const open = addDecimal(input.received, negate(input.billedElsewhere));
  const covered =
    compareDecimal(open, "0") <= 0
      ? "0"
      : compareDecimal(open, input.quantity) < 0
        ? open
        : input.quantity;
  return {
    problems,
    priceVariance: roundDecimal(
      multiplyDecimal(covered, gap, 12),
      input.digits,
    ),
    receiptPrice: roundDecimal(input.receiptPrice, PRICE_SCALE),
  };
}

export type TieOutFigures = {
  receivedValue: string;
  billedValue: string;
  /** Received and not billed yet. */
  openReceipts: string;
  /** Billed before it was received. */
  billsAhead: string;
};

/**
 * One order line's tie-out, everything valued at the receipt price so the
 * figures add up exactly: received − billed = open receipts − bills ahead.
 */
export function tieOutLine(
  input: { received: string; billed: string; receiptPrice: string },
  digits: number,
): TieOutFigures {
  const receivedValue = roundDecimal(
    multiplyDecimal(input.received, input.receiptPrice, 12),
    digits,
  );
  const billedValue = roundDecimal(
    multiplyDecimal(input.billed, input.receiptPrice, 12),
    digits,
  );
  const difference = addDecimal(receivedValue, negate(billedValue));
  const sign = compareDecimal(difference, "0");
  return {
    receivedValue,
    billedValue,
    openReceipts: sign > 0 ? difference : "0",
    billsAhead: sign < 0 ? negate(difference) : "0",
  };
}

/** An amount in the company currency; null when no rate is known. */
export function inCompanyCurrency(
  amount: string,
  sameCurrency: boolean,
  exchangeRate: string | null,
  digits: number,
): string | null {
  if (sameCurrency) return amount;
  if (exchangeRate === null) return null;
  return roundDecimal(multiplyDecimal(amount, exchangeRate, 12), digits);
}

/**
 * A variance split by where the received units are now: the share still
 * in stock (a value from 0 to 1) and the rest, already used. The two parts
 * add up to the variance exactly.
 */
export function splitVariance(
  variance: string,
  inStockShare: string,
  digits: number,
): { inStock: string; used: string } {
  const inStock = roundDecimal(
    multiplyDecimal(variance, inStockShare, 12),
    digits,
  );
  return {
    inStock,
    used: roundDecimal(addDecimal(variance, negate(inStock)), digits),
  };
}

/**
 * The share of received units still in stock: from their cost layers when
 * the receipt opened some (first in, first out), else the item's stock on
 * hand now, up to the units received (the newest stock counts as still
 * there). Nothing received: none.
 */
export function inStockShare(input: {
  received: string;
  layerQuantity: string;
  layerRemaining: string;
  onHand: string;
}): string {
  if (compareDecimal(input.layerQuantity, "0") > 0) {
    return roundDecimal(
      divideDecimal(input.layerRemaining, input.layerQuantity, 12),
      6,
    );
  }
  if (compareDecimal(input.received, "0") <= 0) return "0";
  if (compareDecimal(input.onHand, "0") <= 0) return "0";
  const kept =
    compareDecimal(input.onHand, input.received) < 0
      ? input.onHand
      : input.received;
  return roundDecimal(divideDecimal(kept, input.received, 12), 6);
}
