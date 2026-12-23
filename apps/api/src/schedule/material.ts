import { addDecimal, compareDecimal, multiplyDecimal } from "@margaya/apps";

// Which operations lack material, and when it should be there. Pure. Stock
// and what is on its way go to the orders in the order they are planned, so
// the same kilo is never promised twice.

export type MaterialNeed = {
  operationId: string;
  itemId: string;
  /** Where it is needed: item and site. */
  stockKey: string;
  quantity: string;
};
export type Arrival = { day: string; quantity: string };
export type MaterialGap = {
  operationId: string;
  itemId: string;
  short: string;
  /** YYYY-MM-DD; null: nothing says when. */
  expectedOn: string | null;
};

const smaller = (a: string, b: string) => (compareDecimal(a, b) <= 0 ? a : b);
const minus = (a: string, b: string) => addDecimal(a, multiplyDecimal(b, "-1"));
const isMore = (a: string) => compareDecimal(a, "0") > 0;

export function materialGaps(input: {
  /** Most urgent first. */
  needs: readonly MaterialNeed[];
  stock: ReadonlyMap<string, string>;
  /** On its way per item and site, earliest first. */
  arrivals: ReadonlyMap<string, readonly Arrival[]>;
  /** Ordered today, it is there on this day; per item and site. */
  ifOrderedNow: ReadonlyMap<string, string>;
}): MaterialGap[] {
  const stock = new Map(input.stock);
  const arrivals = new Map(
    [...input.arrivals].map(([key, list]) => [
      key,
      list.map((arrival) => ({ ...arrival })),
    ]),
  );
  return input.needs.flatMap((need) => {
    const free = stock.get(need.stockKey) ?? "0";
    const taken = isMore(free) ? smaller(free, need.quantity) : "0";
    stock.set(need.stockKey, minus(free, taken));
    const short = minus(need.quantity, taken);
    if (!isMore(short)) return [];
    let left = short;
    let expectedOn: string | null = null;
    for (const arrival of arrivals.get(need.stockKey) ?? []) {
      if (!isMore(left)) break;
      if (!isMore(arrival.quantity)) continue;
      const part = smaller(arrival.quantity, left);
      arrival.quantity = minus(arrival.quantity, part);
      left = minus(left, part);
      expectedOn = arrival.day;
    }
    if (isMore(left))
      expectedOn = input.ifOrderedNow.get(need.stockKey) ?? null;
    return [
      {
        operationId: need.operationId,
        itemId: need.itemId,
        short,
        expectedOn,
      },
    ];
  });
}
