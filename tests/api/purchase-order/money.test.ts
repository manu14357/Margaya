import { describe, expect, it } from "vitest";
import {
  currencyAmount,
  currencyDigits,
  lineAmount,
  orderTotals,
  printedAmount,
} from "../../../apps/api/src/purchase-order/money";

const line = (over: Partial<Parameters<typeof lineAmount>[0]> = {}) => ({
  quantity: "1",
  receivedQuantity: "0",
  shortClosedAt: null,
  unitPrice: "0",
  setupPrice: "0",
  ...over,
});

describe("line amounts", () => {
  it("adds without float errors", () => {
    // In floats 1.005 x 100 is 100.49999999999999.
    expect(
      lineAmount(line({ quantity: "100", unitPrice: "1.005" }), "USD"),
    ).toBe("100.5");
    expect(lineAmount(line({ quantity: "3", unitPrice: "0.1" }), "USD")).toBe(
      "0.3",
    );
  });

  it("rounds once, after the setup charge, to the currency's unit", () => {
    const priced = line({
      quantity: "3",
      unitPrice: "0.3333",
      setupPrice: "5",
    });
    expect(lineAmount(priced, "USD")).toBe("6");
    expect(lineAmount(line({ quantity: "3", unitPrice: "33.5" }), "JPY")).toBe(
      "101",
    );
  });

  it("charges a line closed short for what arrived, and nothing for nothing", () => {
    const closed = {
      quantity: "10",
      unitPrice: "2",
      setupPrice: "5",
      shortClosedAt: new Date(),
    };
    expect(lineAmount(line({ ...closed, receivedQuantity: "4" }), "USD")).toBe(
      "13",
    );
    expect(lineAmount(line(closed), "USD")).toBe("0");
  });
});

describe("order totals", () => {
  it("add up from the printed line amounts", () => {
    const totals = orderTotals({
      currency: "USD",
      lines: Array.from({ length: 3 }, () => line({ unitPrice: "0.335" })),
      shippingCost: "10.10",
      taxAmount: "0.2",
    });
    expect(totals.lineAmounts).toEqual(["0.34", "0.34", "0.34"]);
    expect(totals.subtotal).toBe("1.02");
    expect(totals.total).toBe("11.32");
  });

  it("stay exact for amounts a float can't hold", () => {
    const totals = orderTotals({
      currency: "USD",
      lines: [
        line({ unitPrice: "90071992547.99" }),
        line({ unitPrice: "0.01" }),
      ],
      shippingCost: "0",
      taxAmount: "0",
    });
    expect(totals.total).toBe("90071992548");
  });

  it("refuse a total the column can't hold", () => {
    expect(() =>
      orderTotals({
        currency: "USD",
        lines: [line({ quantity: "1000000", unitPrice: "100000" })],
        shippingCost: "0",
        taxAmount: "0",
      }),
    ).toThrow(/too large/);
  });
});

describe("currencies", () => {
  it("know their smallest unit", () => {
    expect(currencyDigits("USD")).toBe(2);
    expect(currencyDigits("JPY")).toBe(0);
    expect(currencyDigits("KWD")).toBe(3);
  });

  it("refuse an amount finer than that", () => {
    expect(currencyAmount("12.50", "USD", "Shipping")).toBe("12.5");
    expect(() => currencyAmount("12.505", "USD", "Shipping")).toThrow(
      /at most 2 decimal places/,
    );
    expect(() => currencyAmount("12.5", "JPY", "Shipping")).toThrow(
      /at most 0 decimal places/,
    );
  });

  it("print exactly, with more decimals for a unit price", () => {
    expect(printedAmount("90071992547409.93", "USD", "en-US")).toBe(
      "$90,071,992,547,409.93",
    );
    expect(printedAmount("0.0125", "USD", "en-US", 6)).toBe("$0.0125");
  });
});
