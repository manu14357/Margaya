import { describe, expect, it } from "vitest";
import {
  budgetUsedPercent,
  currencyDecimals,
  formatHours,
  formatMoney,
  moneyInputValue,
  parseMoneyInput,
  todayIso,
} from "./money";

describe("costing money helpers", () => {
  it("knows each currency's decimals", () => {
    expect(currencyDecimals("USD")).toBe(2);
    expect(currencyDecimals("JPY")).toBe(0);
    expect(currencyDecimals("BHD")).toBe(3);
  });

  it("formats minor units in the currency", () => {
    expect(formatMoney(123450, "USD", "en-US")).toBe("$1,234.50");
    expect(formatMoney(1200, "JPY", "en-US")).toBe("¥1,200");
    expect(formatMoney(-500, "USD", "en-US")).toBe("-$5.00");
  });

  it("reads typed amounts into minor units", () => {
    expect(parseMoneyInput("1234.5", "USD")).toBe(123450);
    expect(parseMoneyInput("1,234.50", "USD")).toBe(123450);
    expect(parseMoneyInput("12,50", "EUR")).toBe(1250);
    expect(parseMoneyInput("12", "USD")).toBe(1200);
    expect(parseMoneyInput("1200", "JPY")).toBe(1200);
    expect(parseMoneyInput("1.234", "BHD")).toBe(1234);
  });

  it("refuses what is not an amount", () => {
    for (const raw of ["", "abc", "-5", "1.234", "1e3", "1.2.3"]) {
      expect(parseMoneyInput(raw, "USD")).toBeNull();
    }
    expect(parseMoneyInput("12.5", "JPY")).toBeNull();
  });

  it("round-trips the input text", () => {
    expect(moneyInputValue(123450, "USD")).toBe("1234.50");
    expect(parseMoneyInput(moneyInputValue(123450, "USD"), "USD")).toBe(123450);
  });

  it("shows hours and budget use", () => {
    expect(formatHours(5400, "en-US")).toBe("1.5");
    expect(budgetUsedPercent(150, 100)).toBe(150);
    expect(budgetUsedPercent(150, null)).toBeNull();
    expect(budgetUsedPercent(150, 0)).toBeNull();
  });

  it("writes today as a local date", () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
  });
});
