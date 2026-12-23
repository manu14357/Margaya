import { describe, expect, it } from "vitest";
import {
  compareRules,
  decodeTrace,
  discounted,
  encodeTrace,
  minorToMajor,
  operationFactor,
  outsidePerUnit,
  type PricingLineFacts,
  type PricingRuleFacts,
  priceByRules,
  priceFromMarkup,
  quotePrice,
  ruleMatches,
} from "../../../apps/api/src/finance/pricing-math";

const rule = (over: Partial<PricingRuleFacts> = {}): PricingRuleFacts => ({
  id: "r1",
  name: "Rule",
  active: true,
  priority: 0,
  customerId: null,
  customerType: null,
  itemId: null,
  itemCategoryId: null,
  minQuantity: null,
  validFrom: null,
  validTo: null,
  kind: "discount",
  unitPrice: null,
  currency: null,
  discountPercent: "10",
  ...over,
});
const line = (over: Partial<PricingLineFacts> = {}): PricingLineFacts => ({
  customerId: "c1",
  customerType: "Distributor",
  itemId: "i1",
  itemCategoryId: "g1",
  quantity: "10",
  currency: "USD",
  onDate: "2027-01-15",
  listPrice: "5",
  listName: "Standard",
  ...over,
});
const price = (over: Partial<PricingRuleFacts>) =>
  rule({ kind: "price", unitPrice: "4", currency: "USD", ...over });

describe("which lines a rule fits", () => {
  it("needs every condition it names", () => {
    expect(ruleMatches(rule(), line())).toBe(true);
    expect(ruleMatches(rule({ customerId: "c2" }), line())).toBe(false);
    expect(ruleMatches(rule({ itemId: "i2" }), line())).toBe(false);
    expect(ruleMatches(rule({ itemCategoryId: "g2" }), line())).toBe(false);
    expect(ruleMatches(rule({ customerId: "c1", itemId: "i2" }), line())).toBe(
      false,
    );
    expect(ruleMatches(rule({ active: false }), line())).toBe(false);
  });

  it("compares customer types without case or spaces", () => {
    const type = rule({ customerType: " distributor " });
    expect(ruleMatches(type, line())).toBe(true);
    expect(ruleMatches(type, line({ customerType: null }))).toBe(false);
  });

  it("counts from the quantity itself, and both dates", () => {
    const from = rule({ minQuantity: "10" });
    expect(ruleMatches(from, line({ quantity: "10" }))).toBe(true);
    expect(ruleMatches(from, line({ quantity: "9.999" }))).toBe(false);
    const dated = rule({ validFrom: "2027-01-15", validTo: "2027-01-15" });
    expect(ruleMatches(dated, line())).toBe(true);
    expect(ruleMatches(dated, line({ onDate: "2027-01-14" }))).toBe(false);
    expect(ruleMatches(dated, line({ onDate: "2027-01-16" }))).toBe(false);
  });

  it("needs the currency for a price and a list price for a discount", () => {
    expect(ruleMatches(price({}), line({ currency: "EUR" }))).toBe(false);
    expect(ruleMatches(price({}), line({ listPrice: null }))).toBe(true);
    expect(ruleMatches(rule(), line({ listPrice: null }))).toBe(false);
  });
});

describe("which rule wins", () => {
  const first = (...rules: PricingRuleFacts[]) =>
    [...rules].sort(compareRules)[0]?.id;

  it("priority, then customer, then item, then quantity, then name", () => {
    expect(
      first(
        rule({ id: "own", customerId: "c1" }),
        rule({ id: "p", priority: 1 }),
      ),
    ).toBe("p");
    expect(
      first(
        rule({ id: "type", customerType: "Distributor", itemId: "i1" }),
        rule({ id: "own", customerId: "c1" }),
      ),
    ).toBe("own");
    expect(
      first(
        rule({ id: "group", itemCategoryId: "g1" }),
        rule({ id: "item", itemId: "i1" }),
      ),
    ).toBe("item");
    expect(
      first(
        rule({ id: "ten", minQuantity: "10" }),
        rule({ id: "nine", minQuantity: "9" }),
      ),
    ).toBe("ten");
    expect(
      first(rule({ id: "b", name: "B" }), rule({ id: "a", name: "A" })),
    ).toBe("a");
  });

  it("passes over a better rule that doesn't fit", () => {
    const found = priceByRules(
      [
        price({ id: "eur", priority: 9, currency: "EUR" }),
        rule({ id: "ten", discountPercent: "8" }),
      ],
      line(),
    );
    expect(found?.pricingRuleId).toBe("ten");
    expect(Number(found?.unitPrice)).toBe(4.6);
    expect(found?.trace).toEqual({
      kind: "discount",
      rule: "Rule",
      percent: expect.stringMatching(/^8(\.0+)?$/),
      list: "Standard",
    });
  });

  it("gives nothing when no rule fits", () => {
    expect(priceByRules([rule({ itemId: "i2" })], line())).toBeNull();
    expect(priceByRules([], line())).toBeNull();
  });
});

describe("the numbers", () => {
  it("takes a percent off at six decimals", () => {
    expect(Number(discounted("9.99", "12.5"))).toBe(8.74125);
    expect(Number(discounted("5", "100"))).toBe(0);
    expect(Number(discounted("5", "0"))).toBe(5);
  });

  it("puts a markup on a cost", () => {
    expect(Number(priceFromMarkup("18.4", "50"))).toBe(27.6);
    expect(Number(priceFromMarkup("0.333333", "33.333"))).toBe(0.444443);
    expect(Number(priceFromMarkup("7", "0"))).toBe(7);
  });

  it("prices each part of the cost with its own markup", () => {
    const parts = { material: "10", operations: "6", outside: "4" };
    const even = quotePrice("20", parts, {
      material: "25",
      operations: "25.0",
      outside: "25",
    });
    expect(even.markups).toBeNull();
    expect(Number(even.markupPercent)).toBe(25);
    expect(Number(even.unitPrice)).toBe(25);

    const split = quotePrice("20", parts, {
      material: "20",
      operations: "50",
      outside: "0",
    });
    // 12 + 9 + 4 = 25, which is 25% over the cost of 20.
    expect(Number(split.unitPrice)).toBe(25);
    expect(Number(split.markupPercent)).toBe(25);
    expect(split.markups).toEqual({
      material: "20",
      operations: "50",
      outside: "0",
    });

    const free = quotePrice(
      "0",
      { material: "0", operations: "0", outside: "0" },
      { material: "10", operations: "20", outside: "0" },
    );
    expect(Number(free.unitPrice)).toBe(0);
    expect(free.markupPercent).toBeNull();
  });

  it("spreads a supplier's minimum over the lot", () => {
    expect(outsidePerUnit(150, 10_000, 10)).toBe(1_000);
    expect(outsidePerUnit(150, 10_000, 100)).toBe(150);
    expect(outsidePerUnit(150, 10_000, 0)).toBe(10_000);
  });

  it("reads how many pieces an operation makes for one root unit", () => {
    const nodes = [{ key: "a/b", extendedQuantity: 3 }];
    expect(operationFactor("a/b#op", nodes)).toBe(3);
    expect(operationFactor("other#op", nodes)).toBe(1);
  });

  it("turns minor units into the currency", () => {
    expect(Number(minorToMajor(1234, 2))).toBe(12.34);
    expect(Number(minorToMajor(1234, 0))).toBe(1234);
  });
});

describe("the trace", () => {
  it("reads back what it wrote and refuses the rest", () => {
    const trace = {
      kind: "discount",
      rule: "Distributor rule",
      percent: "8",
      list: null,
    } as const;
    expect(decodeTrace(encodeTrace(trace))).toEqual(trace);
    expect(decodeTrace("not json")).toBeNull();
    expect(decodeTrace('{"kind":"price"}')).toBeNull();
    expect(decodeTrace(null)).toBeNull();
  });
});
