/**
 * The one precision rule for app quantities, shared by the API, SQL and the
 * web so they never disagree:
 *
 * - Quantities are decimal strings, never floats. The database stores them
 *   as `numeric(18, 6)`, so the scale is 6 decimal places everywhere.
 * - Rounding is half away from zero (2.5 → 3, -2.5 → -3), the same as
 *   PostgreSQL's `round()` on `numeric`.
 * - Two quantities are equal when they are equal after rounding to the
 *   scale. Exact decimal arithmetic leaves no float noise to tolerate.
 * - A total split into parts uses the largest remainder, so the parts add up
 *   to the total exactly and no part moves by more than one last-place unit.
 *
 * All arithmetic runs on exact fractions of BigInts and rounds once, at the
 * end.
 */

export const QUANTITY_SCALE = 6;
/** Digits before the point a `numeric(18, 6)` holds. */
export const QUANTITY_INTEGER_DIGITS = 12;

const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

type Fraction = { num: bigint; den: bigint };

export function isDecimalString(value: unknown): value is string {
  return typeof value === "string" && DECIMAL_PATTERN.test(value);
}

function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent);
}

function abs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function toFraction(value: string): Fraction {
  if (!isDecimalString(value)) {
    throw new RangeError(`Not a decimal number: ${value}`);
  }
  const negative = value.startsWith("-");
  const digits = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = digits.split(".");
  const num = BigInt(`${whole}${fraction}`) * (negative ? -1n : 1n);
  return { num, den: pow10(fraction.length) };
}

/** Rounds num/den to whole units, half away from zero. */
function roundQuotient(num: bigint, den: bigint): bigint {
  const sign = num < 0n !== den < 0n ? -1n : 1n;
  const n = abs(num);
  const d = abs(den);
  const quotient = n / d;
  const remainder = n % d;
  return sign * (remainder * 2n >= d ? quotient + 1n : quotient);
}

/** Writes `units` (in steps of 10^-scale) as a decimal string without trailing zeros. */
function formatUnits(units: bigint, scale: number): string {
  const negative = units < 0n;
  const digits = abs(units)
    .toString()
    .padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative && units !== 0n ? `-${text}` : text;
}

function fractionToUnits(value: Fraction, scale: number): bigint {
  return roundQuotient(value.num * pow10(scale), value.den);
}

/** Rounds a decimal string to `scale` places, half away from zero. */
export function roundDecimal(
  value: string,
  scale: number = QUANTITY_SCALE,
): string {
  return formatUnits(fractionToUnits(toFraction(value), scale), scale);
}

/** Fraction digits a decimal string carries, ignoring trailing zeros. */
export function decimalPlaces(value: string): number {
  if (!isDecimalString(value)) {
    throw new RangeError(`Not a decimal number: ${value}`);
  }
  const [, fraction = ""] = value.split(".");
  return fraction.replace(/0+$/, "").length;
}

/** -1, 0 or 1, comparing after rounding both sides to `scale`. */
export function compareDecimal(
  a: string,
  b: string,
  scale: number = QUANTITY_SCALE,
): -1 | 0 | 1 {
  const left = fractionToUnits(toFraction(a), scale);
  const right = fractionToUnits(toFraction(b), scale);
  return left === right ? 0 : left < right ? -1 : 1;
}

export function decimalEquals(
  a: string,
  b: string,
  scale: number = QUANTITY_SCALE,
): boolean {
  return compareDecimal(a, b, scale) === 0;
}

export function addDecimal(
  a: string,
  b: string,
  scale: number = QUANTITY_SCALE,
): string {
  const left = toFraction(a);
  const right = toFraction(b);
  return formatUnits(
    fractionToUnits(
      {
        num: left.num * right.den + right.num * left.den,
        den: left.den * right.den,
      },
      scale,
    ),
    scale,
  );
}

export function multiplyDecimal(
  a: string,
  b: string,
  scale: number = QUANTITY_SCALE,
): string {
  const left = toFraction(a);
  const right = toFraction(b);
  return formatUnits(
    fractionToUnits(
      { num: left.num * right.num, den: left.den * right.den },
      scale,
    ),
    scale,
  );
}

export function divideDecimal(
  a: string,
  b: string,
  scale: number = QUANTITY_SCALE,
): string {
  const left = toFraction(a);
  const right = toFraction(b);
  if (right.num === 0n) throw new RangeError("Division by zero");
  return formatUnits(
    fractionToUnits(
      { num: left.num * right.den, den: left.den * right.num },
      scale,
    ),
    scale,
  );
}

/**
 * Multiplies `value` by a chain of factors, each optionally inverted, and
 * rounds once at the end. Used by unit conversion so a path through several
 * units never loses precision on the way.
 */
export function scaleByFactors(
  value: string,
  factors: readonly { factor: string; invert?: boolean }[],
  scale: number = QUANTITY_SCALE,
): string {
  let result = toFraction(value);
  for (const step of factors) {
    const factor = toFraction(step.factor);
    if (factor.num === 0n)
      throw new RangeError("A conversion factor cannot be zero");
    result = step.invert
      ? { num: result.num * factor.den, den: result.den * factor.num }
      : { num: result.num * factor.num, den: result.den * factor.den };
  }
  return formatUnits(fractionToUnits(result, scale), scale);
}

/** Whether a quantity fits `numeric(18, 6)` once rounded. */
export function fitsQuantityColumn(value: string): boolean {
  if (!isDecimalString(value)) return false;
  const units = abs(fractionToUnits(toFraction(value), QUANTITY_SCALE));
  return units < pow10(QUANTITY_INTEGER_DIGITS + QUANTITY_SCALE);
}

/**
 * Splits `total` over `weights` so the parts, rounded to `scale`, add up to
 * the rounded total exactly (largest remainder). Parts start rounded toward
 * zero; the leftover last-place units go to the parts with the largest
 * remainders, ties to the earlier part. Weights must be zero or positive and
 * not all zero.
 */
export function splitDecimal(
  total: string,
  weights: readonly string[],
  scale: number = QUANTITY_SCALE,
): string[] {
  if (weights.length === 0) throw new RangeError("Nothing to split over");
  const parsed = weights.map(toFraction);
  if (parsed.some((weight) => weight.num < 0n)) {
    throw new RangeError("Weights cannot be negative");
  }
  // Bring every weight to one common denominator.
  const common = parsed.reduce(
    (den, weight) => (den > weight.den ? den : weight.den),
    1n,
  );
  const scaled = parsed.map((weight) => weight.num * (common / weight.den));
  const weightSum = scaled.reduce((sum, weight) => sum + weight, 0n);
  if (weightSum === 0n) throw new RangeError("Weights cannot all be zero");

  const totalUnits = fractionToUnits(toFraction(total), scale);
  const sign = totalUnits < 0n ? -1n : 1n;
  const units = abs(totalUnits);

  const shares = scaled.map((weight, index) => {
    const exact = units * weight;
    return { index, floor: exact / weightSum, remainder: exact % weightSum };
  });
  let leftover = units - shares.reduce((sum, share) => sum + share.floor, 0n);
  const order = [...shares].sort((a, b) =>
    a.remainder === b.remainder
      ? a.index - b.index
      : a.remainder > b.remainder
        ? -1
        : 1,
  );
  const result = shares.map((share) => share.floor);
  for (const share of order) {
    if (leftover === 0n) break;
    result[share.index] = (result[share.index] ?? 0n) + 1n;
    leftover -= 1n;
  }
  return result.map((part) => formatUnits(part * sign, scale));
}
