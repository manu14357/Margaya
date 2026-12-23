import { describe, expect, it } from "vitest";
import {
  billLineAmount,
  billTotals,
  inCompanyCurrency,
  inStockShare,
  matchLine,
  splitVariance,
  tieOutLine,
  weightedReceiptPrice,
} from "../../../apps/api/src/finance/bills/math";

// Decimal text compares by value: "12.5" equals "12.50".
const same = (actual: string | null, expected: string) => {
  expect(actual).not.toBeNull();
  expect(Number(actual), `${actual} vs ${expected}`).toBe(Number(expected));
};

const match = (over: Partial<Parameters<typeof matchLine>[0]> = {}) =>
  matchLine({
    quantity: "10",
    unitPrice: "5",
    ordered: "10",
    received: "10",
    orderPrice: "5",
    billedElsewhere: "0",
    receiptPrice: "5",
    pricePct: "0",
    quantityPct: "0",
    digits: 2,
    ...over,
  });

describe("bill line amounts and totals", () => {
  it("rounds each line to the currency", () => {
    same(billLineAmount({ quantity: "3", unitPrice: "0.3333" }, 2), "1");
    same(billLineAmount({ quantity: "2", unitPrice: "10.125" }, 0), "20");
  });

  it("taxes once per code and rate, on the sum of its lines", () => {
    const totals = billTotals(
      [
        { amount: "10.01", taxCodeId: "vat", taxRate: "20" },
        { amount: "10.01", taxCodeId: "vat", taxRate: "20" },
        { amount: "5", taxCodeId: "low", taxRate: "5" },
        { amount: "7", taxCodeId: null, taxRate: null },
      ],
      2,
    );
    same(totals.subtotal, "32.02");
    // 20.02 × 20% = 4.004 → 4.00; 5 × 5% = 0.25.
    same(totals.taxTotal, "4.25");
    same(totals.total, "36.27");
    expect(totals.taxes).toHaveLength(2);
    const vat = totals.taxes.find((tax) => tax.taxCodeId === "vat");
    same(vat?.base ?? null, "20.02");
    same(vat?.tax ?? null, "4");
  });

  it("keeps a code at two rates apart", () => {
    const totals = billTotals(
      [
        { amount: "100", taxCodeId: "vat", taxRate: "20" },
        { amount: "100", taxCodeId: "vat", taxRate: "19" },
      ],
      2,
    );
    expect(totals.taxes).toHaveLength(2);
    same(totals.taxTotal, "39");
  });
});

describe("receipt price", () => {
  it("weights receipt prices by quantity", () => {
    same(
      weightedReceiptPrice(
        [
          { quantity: "4", unitPrice: "10" },
          { quantity: "6", unitPrice: "12" },
        ],
        "9",
      ),
      "11.2",
    );
  });

  it("falls back to the order price without receipts", () => {
    same(weightedReceiptPrice([], "9.5"), "9.5");
    same(
      weightedReceiptPrice([{ quantity: "0", unitPrice: "3" }], "9.5"),
      "9.5",
    );
  });
});

describe("three-way match of a line", () => {
  it("passes when quantity and price agree", () => {
    const result = match();
    expect(result.problems).toEqual([]);
    same(result.priceVariance, "0");
  });

  it("flags a line on an order line with nothing received", () => {
    const result = match({ received: "0" });
    expect(result.problems.map((problem) => problem.code)).toEqual([
      "not_received",
    ]);
    // Nothing received: no units to compare prices on.
    same(result.priceVariance, "0");
  });

  it("flags more billed than received, counting other bills", () => {
    const result = match({ quantity: "6", billedElsewhere: "5" });
    expect(result.problems).toEqual([
      {
        code: "quantity_over_received",
        values: { billed: expect.any(String), received: expect.any(String) },
      },
    ]);
    same(result.problems[0]?.values?.billed ?? null, "11");
    same(result.problems[0]?.values?.received ?? null, "10");
  });

  it("allows the quantity tolerance", () => {
    expect(match({ quantity: "10.5", quantityPct: "5" }).problems).toEqual([]);
    expect(
      match({ quantity: "10.6", quantityPct: "5" }).problems[0]?.code,
    ).toBe("quantity_over_received");
  });

  it("flags a price outside the tolerance, both ways", () => {
    const above = match({ unitPrice: "5.2", pricePct: "2" });
    expect(above.problems[0]?.code).toBe("price_above_receipt");
    same(above.problems[0]?.values?.billPrice ?? null, "5.2");
    same(above.problems[0]?.values?.receiptPrice ?? null, "5");
    expect(match({ unitPrice: "4.8", pricePct: "2" }).problems[0]?.code).toBe(
      "price_below_receipt",
    );
    expect(match({ unitPrice: "5.1", pricePct: "2" }).problems).toEqual([]);
  });

  it("keeps a voided or foreign receipt as a problem", () => {
    expect(match({ receiptProblem: "receipt_voided" }).problems[0]?.code).toBe(
      "receipt_voided",
    );
    expect(
      match({ receiptProblem: "receipt_other_order" }).problems[0]?.code,
    ).toBe("receipt_other_order");
  });

  it("counts the variance on received units not billed before", () => {
    // 10 received, 4 billed elsewhere: 6 of these 8 units are covered.
    const result = match({
      quantity: "8",
      billedElsewhere: "4",
      unitPrice: "5.5",
      pricePct: "100",
      quantityPct: "100",
    });
    same(result.priceVariance, "3");
    // Billed below the receipt price: a negative variance.
    same(match({ unitPrice: "4.75", pricePct: "10" }).priceVariance, "-2.5");
  });
});

describe("tie-out of an order line", () => {
  it("shows received and not billed as open receipts", () => {
    const line = tieOutLine(
      { received: "10", billed: "4", receiptPrice: "2.5" },
      2,
    );
    same(line.receivedValue, "25");
    same(line.billedValue, "10");
    same(line.openReceipts, "15");
    same(line.billsAhead, "0");
  });

  it("shows billed and not received as bills ahead", () => {
    const line = tieOutLine(
      { received: "2", billed: "5", receiptPrice: "3" },
      2,
    );
    same(line.openReceipts, "0");
    same(line.billsAhead, "9");
  });

  it("adds up exactly with rounding: received − billed = open − ahead", () => {
    const lines = [
      { received: "3", billed: "1", receiptPrice: "0.3333" },
      { received: "1", billed: "2", receiptPrice: "1.005" },
      { received: "7", billed: "7", receiptPrice: "2.675" },
    ].map((input) => tieOutLine(input, 2));
    const sum = (pick: (line: (typeof lines)[number]) => string) =>
      lines.reduce(
        (total, line) => total + Math.round(Number(pick(line)) * 100),
        0,
      );
    expect(
      sum((line) => line.receivedValue) - sum((line) => line.billedValue),
    ).toBe(sum((line) => line.openReceipts) - sum((line) => line.billsAhead));
  });
});

describe("company currency", () => {
  it("converts through the bill's rate, or says it can't", () => {
    same(inCompanyCurrency("10", true, null, 2), "10");
    same(inCompanyCurrency("10", false, "1.23456", 2), "12.35");
    expect(inCompanyCurrency("10", false, null, 2)).toBeNull();
  });
});

describe("the variance split by stock", () => {
  it("takes the share from the receipt's cost layers when there are some", () => {
    same(
      inStockShare({
        received: "10",
        layerQuantity: "10",
        layerRemaining: "4",
        onHand: "99",
      }),
      "0.4",
    );
  });

  it("else counts the stock on hand, up to the units received", () => {
    const share = (onHand: string, received = "10") =>
      inStockShare({
        received,
        layerQuantity: "0",
        layerRemaining: "0",
        onHand,
      });
    same(share("3"), "0.3");
    same(share("25"), "1");
    same(share("-2"), "0");
    same(share("5", "0"), "0");
  });

  it("splits so the parts add up to the variance", () => {
    const parts = splitVariance("10.01", "0.333333", 2);
    same(parts.inStock, "3.34");
    same(parts.used, "6.67");
    const negative = splitVariance("-7.5", "1", 2);
    same(negative.inStock, "-7.5");
    same(negative.used, "0");
  });
});
