// Pure geometry and number helpers of the control charts. Unlike the count
// charts, a control chart's axis does not start at 0: the spread around the
// mean is what it shows.

export type ControlPoint = {
  value: number | null;
  lower: number;
  upper: number;
};

/** Decimals that still tell points apart: two digits into the spread. */
export function readingDecimals(spread: number): number {
  if (!(spread > 0)) return 4;
  return Math.min(6, Math.max(0, Math.ceil(-Math.log10(spread)) + 1));
}

/** Round ticks on a 1-2-5 step that cover `min` to `max`. */
export function domainTicks(min: number, max: number, count = 4): number[] {
  const span = max - min;
  if (!(span > 0)) return [min];
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const factor =
    [1, 2, 5, 10].find((step) => step * magnitude >= raw - 1e-12) ?? 10;
  const step = factor * magnitude;
  const decimals = Math.min(
    12,
    Math.max(0, -Math.floor(Math.log10(step) + 1e-9)),
  );
  const first = Math.floor(min / step + 1e-9);
  const last = Math.ceil(max / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, index) =>
    Number(((first + index) * step).toFixed(decimals)),
  );
}

/** Every point and limit, with the mean; a flat line gets some air. */
export function controlDomain(
  points: readonly ControlPoint[],
  center: number,
): [number, number] {
  let low = center;
  let high = center;
  for (const { value, lower, upper } of points) {
    low = Math.min(low, lower, value ?? lower);
    high = Math.max(high, upper, value ?? upper);
  }
  if (high > low) return [low, high];
  const air = Math.abs(center) * 0.01 || 1;
  return [low - air, high + air];
}

/** A limit line that steps where the subgroup size changes. */
export function stepPath(
  values: readonly number[],
  xOf: (index: number) => number,
  yOf: (value: number) => number,
  [left, right]: readonly [number, number],
): string {
  return values
    .map((value, index) => {
      const start = index === 0 ? left : (xOf(index - 1) + xOf(index)) / 2;
      const end =
        index === values.length - 1 ? right : (xOf(index) + xOf(index + 1)) / 2;
      const y = yOf(value);
      return `${index === 0 ? "M" : "L"}${start},${y} L${end},${y}`;
    })
    .join(" ");
}

/** How a Cpk reads: 1.33 is the usual minimum, 1 only just fits. */
export function capabilityLevel(cpk: number): "capable" | "marginal" | "poor" {
  if (cpk >= 1.33) return "capable";
  return cpk >= 1 ? "marginal" : "poor";
}
