import { describe, expect, it } from "vitest";
import {
  cleanCustomerFields,
  cleanPercent,
} from "../../../apps/api/src/customer/customers";
import { cleanBreaks } from "../../../apps/api/src/customer/price-lists";
import {
  bestBreak,
  customerProblems,
} from "../../../apps/api/src/customer/service";
import { isShareableType } from "../../../apps/api/src/customer/shared-files";
import {
  breaksSalesRule,
  netUnitPrice,
} from "../../../apps/api/src/sales/rules";

// The pure rules behind customers, prices and sales rules.

const line = (values: Partial<Parameters<typeof breaksSalesRule>[2]> = {}) => ({
  itemId: "item",
  quantity: "10",
  unitPrice: "2",
  discountPercent: "0",
  ...values,
});

describe("price breaks", () => {
  it("cleans, sorts and refuses the same quantity twice", () => {
    expect(
      cleanBreaks([
        { minQuantity: "100", unitPrice: "1.50" },
        { minQuantity: " 1 ", unitPrice: "2" },
      ]),
    ).toEqual([
      { minQuantity: "1", unitPrice: "2" },
      { minQuantity: "100", unitPrice: "1.5" },
    ]);
    expect(() =>
      cleanBreaks([
        { minQuantity: "1", unitPrice: "2" },
        { minQuantity: "1.0", unitPrice: "3" },
      ]),
    ).toThrow();
    expect(() => cleanBreaks([{ minQuantity: "0", unitPrice: "2" }])).toThrow();
    expect(() =>
      cleanBreaks([{ minQuantity: "1", unitPrice: "-2" }]),
    ).toThrow();
    expect(() =>
      cleanBreaks([{ minQuantity: "1", unitPrice: "0.1234567" }]),
    ).toThrow();
    expect(cleanBreaks([])).toEqual([]);
  });

  it("picks the highest break the quantity reaches", () => {
    const breaks = [
      { minQuantity: "1", unitPrice: "2" },
      { minQuantity: "100", unitPrice: "1.5" },
      { minQuantity: "10", unitPrice: "1.8" },
    ];
    expect(bestBreak(breaks, "5")?.unitPrice).toBe("2");
    expect(bestBreak(breaks, "10")?.unitPrice).toBe("1.8");
    expect(bestBreak(breaks, "1000")?.unitPrice).toBe("1.5");
    expect(bestBreak(breaks, "0.5")).toBeNull();
  });
});

describe("customer status on documents", () => {
  const customer = (status: string) =>
    ({ id: "c", name: "Northwind", status }) as Parameters<
      typeof customerProblems
    >[0];

  it("blocks a turned-off customer and warns about one on hold", () => {
    expect(customerProblems(customer("active"), "commit")).toEqual([]);
    expect(customerProblems(customer("prospect"), "commit")).toEqual([]);
    expect(customerProblems(customer("inactive"), "draft")[0]).toMatchObject({
      code: "customer_inactive",
      severity: "block",
    });
    expect(customerProblems(customer("on_hold"), "draft")[0]?.severity).toBe(
      "warn",
    );
    expect(customerProblems(customer("on_hold"), "commit")[0]?.severity).toBe(
      "block",
    );
  });
});

describe("sales rules", () => {
  it("works out the price after the discount", () => {
    expect(netUnitPrice({ unitPrice: "10", discountPercent: "15" })).toBe(
      "8.5",
    );
    expect(netUnitPrice({ unitPrice: "10", discountPercent: "" })).toBe("10");
  });

  it("checks quantities, steps, prices and discounts", () => {
    expect(breaksSalesRule("not_sold", null, line())).toBe(true);
    expect(breaksSalesRule("min_quantity", "20", line())).toBe(true);
    expect(breaksSalesRule("min_quantity", "10", line())).toBe(false);
    expect(breaksSalesRule("max_quantity", "5", line())).toBe(true);
    expect(breaksSalesRule("quantity_multiple", "5", line())).toBe(false);
    expect(breaksSalesRule("quantity_multiple", "3", line())).toBe(true);
    expect(
      breaksSalesRule("quantity_multiple", "0.25", line({ quantity: "1.5" })),
    ).toBe(false);
    expect(
      breaksSalesRule("min_unit_price", "1.8", line({ discountPercent: "15" })),
    ).toBe(true);
    expect(
      breaksSalesRule(
        "max_discount_percent",
        "10",
        line({ discountPercent: "12" }),
      ),
    ).toBe(true);
  });

  it("leaves one-off charges and missing limits alone", () => {
    const charge = line({ itemId: null, quantity: "1" });
    expect(breaksSalesRule("min_quantity", "5", charge)).toBe(false);
    expect(breaksSalesRule("min_unit_price", "100", charge)).toBe(false);
    expect(breaksSalesRule("min_quantity", null, line())).toBe(false);
    expect(
      breaksSalesRule(
        "max_discount_percent",
        "5",
        line({ itemId: null, discountPercent: "6" }),
      ),
    ).toBe(true);
  });
});

describe("customer fields", () => {
  it("cleans percentages and refuses nonsense", () => {
    expect(cleanPercent(" 8.25% ", "taxPercent")).toBe("8.25");
    expect(() => cleanPercent("101", "taxPercent")).toThrow();
    expect(() => cleanPercent("abc", "taxPercent")).toThrow();
  });

  it("keeps only web addresses as a website, and needs a name", () => {
    expect(() =>
      cleanCustomerFields({ website: "javascript:alert(1)" }),
    ).toThrow();
    expect(() => cleanCustomerFields({ name: "   " })).toThrow();
    expect(
      cleanCustomerFields({ name: " Northwind ", type: "" }),
    ).toMatchObject({ name: "Northwind", type: null });
  });

  it("shares only PDFs and pictures with a customer", () => {
    expect(isShareableType("application/pdf")).toBe(true);
    expect(isShareableType("image/PNG; charset=binary")).toBe(true);
    expect(isShareableType("text/html")).toBe(false);
    expect(isShareableType("image/svg+xml")).toBe(false);
  });
});
