import {
  addDecimal,
  compareDecimal,
  divideDecimal,
  multiplyDecimal,
  roundDecimal,
} from "@margaya/apps";
import { currencyDecimals } from "../costing/money";

// The arithmetic of an order's costs, kept free of the database. Money is a
// decimal string in major units; every amount is rounded once, to the scale
// the ledger stores.

export const AMOUNT_SCALE = 4;
const SECONDS_PER_HOUR = 3600;

/** An hourly rate in minor units as the major units of its currency. */
export function hourlyRate(rateMinor: number, currency: string): string {
  return divideDecimal(
    // An average of several work centers can be a fraction of a minor unit.
    roundDecimal(rateMinor.toFixed(6)),
    (10n ** BigInt(currencyDecimals(currency))).toString(),
  );
}

export function hoursOf(seconds: number): string {
  return divideDecimal(String(Math.max(0, seconds)), String(SECONDS_PER_HOUR));
}

/** `seconds` of work at an hourly rate, rounded once at the end. */
export function timeAmount(seconds: number, rate: string): string {
  return divideDecimal(
    multiplyDecimal(String(Math.max(0, seconds)), rate, 12),
    String(SECONDS_PER_HOUR),
    AMOUNT_SCALE,
  );
}

export function quantityAmount(quantity: string, unitCost: string): string {
  return multiplyDecimal(quantity, unitCost, AMOUNT_SCALE);
}

/**
 * What `pieces` of outside work cost at their purchase line's price: the
 * line's total (quantity times unit price, plus its setup charge) spread over
 * the pieces ordered, so receiving every piece charges the whole line.
 */
export function outsideAmount(input: {
  pieces: string;
  lineQuantity: string;
  unitPrice: string;
  setupPrice: string;
}): string {
  if (compareDecimal(input.lineQuantity, "0") <= 0) return "0";
  const lineTotal = addDecimal(
    multiplyDecimal(input.lineQuantity, input.unitPrice, 12),
    input.setupPrice,
    12,
  );
  return divideDecimal(
    multiplyDecimal(lineTotal, input.pieces, 12),
    input.lineQuantity,
    AMOUNT_SCALE,
  );
}

export const isZero = (value: string, scale = AMOUNT_SCALE) =>
  compareDecimal(value, "0", scale) === 0;

export function negate(value: string, scale = 6): string {
  return multiplyDecimal(value, "-1", scale);
}

/** Smaller or larger of two decimals, at full scale. */
export function minDecimal(a: string, b: string): string {
  return compareDecimal(a, b) <= 0 ? a : b;
}

export type WorkedTime = { id: string; startMs: number; seconds: number };

/**
 * How much of each entry no earlier one covers. Overhead is charged on
 * these: a person and a machine working the same hour cost it once.
 */
export function uncoveredSeconds(
  entries: readonly WorkedTime[],
): Map<string, number> {
  const result = new Map<string, number>();
  let coveredUntil = Number.NEGATIVE_INFINITY;
  const inOrder = [...entries].sort(
    (a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id),
  );
  for (const entry of inOrder) {
    const end = entry.startMs + Math.max(0, entry.seconds) * 1000;
    const from = Math.max(entry.startMs, coveredUntil);
    result.set(entry.id, Math.max(0, Math.round((end - from) / 1000)));
    coveredUntil = Math.max(coveredUntil, end);
  }
  return result;
}

/**
 * What a receipt of finished goods moves out of the order. Material taken by
 * itself with the pieces received (backflush) belongs to those pieces alone;
 * the rest of the cost so far is spread over all the pieces wanted, so an
 * early receipt never carries what later pieces use.
 */
export function receivedShare(input: {
  /** Everything charged to the order so far. */
  charged: string;
  /** The part of it that is backflushed material. */
  backflushed: string;
  /** What earlier receipts moved out, above zero. */
  moved: string;
  /** Pieces received so far, this receipt included. */
  received: string;
  /** Pieces wanted. */
  wanted: string;
  /** The last receipt: everything left goes with it. */
  final: boolean;
}): string {
  const left = addDecimal(input.charged, negate(input.moved), AMOUNT_SCALE);
  if (compareDecimal(left, "0", AMOUNT_SCALE) <= 0) return "0";
  if (input.final || compareDecimal(input.received, input.wanted) >= 0) {
    return left;
  }
  const shared = addDecimal(input.charged, negate(input.backflushed));
  const due = addDecimal(
    addDecimal(
      input.backflushed,
      divideDecimal(
        multiplyDecimal(shared, input.received, 12),
        input.wanted,
        AMOUNT_SCALE,
      ),
    ),
    negate(input.moved),
    AMOUNT_SCALE,
  );
  if (compareDecimal(due, "0", AMOUNT_SCALE) <= 0) return "0";
  return minDecimal(due, left);
}
