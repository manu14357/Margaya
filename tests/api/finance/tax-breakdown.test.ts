import { describe, expect, it } from "vitest";
import {
  inCompanyCurrency,
  salesTaxBreakdown,
  salesTotals,
} from "../../../apps/api/src/sales/money";

const line = (
  unitPrice: string,
  taxRate: string | null = null,
  code: string | null = null,
  quantity = "1",
) => ({ quantity, unitPrice, taxRate, taxCodeId: code, taxCode: code });

describe("sales tax per code", () => {
  it("rounds once per code, on the sum of its lines", () => {
    // Two lines of 0.12 at 20 %: 0.048 rounded once, not 0.02 twice.
    const totals = salesTotals(
      [line("0.12", "20", "VAT"), line("0.12", "20", "VAT")],
      "0",
      "USD",
    );
    expect(totals.tax).toBe("0.05");
    expect(totals.total).toBe("0.29");
  });

  it("keeps one code's lines apart when they kept different rates", () => {
    const rows = salesTaxBreakdown(
      [line("10", "20", "VAT"), line("10", "25", "VAT"), line("10")],
      "8",
      "USD",
    );
    expect(rows.map((row) => [row.code, row.rate, row.tax])).toEqual([
      ["VAT", "20", "2"],
      ["VAT", "25", "2.5"],
      [null, "8", "0.8"],
    ]);
  });

  it("taxes a zero-rated code at zero, not at the document's percent", () => {
    expect(salesTotals([line("10", "0", "EXEMPT")], "20", "USD").tax).toBe("0");
  });

  it("adds up a document without codes as it did before", () => {
    const totals = salesTotals([line("19.99", null, null, "3")], "8.25", "USD");
    expect(totals).toMatchObject({
      subtotal: "59.97",
      tax: "4.95",
      total: "64.92",
    });
  });
});

describe("inCompanyCurrency", () => {
  const at = (exchangeRate: string | null, currency = "EUR") =>
    inCompanyCurrency("100", {
      currency,
      companyCurrency: "USD",
      exchangeRate,
    });
  it("uses the kept rate, and has no answer without one", () => {
    expect(at("1.0855")).toBe("108.55");
    expect(at(null)).toBeNull();
    expect(at("0")).toBeNull();
    expect(at(null, "USD")).toBe("100");
  });
});
