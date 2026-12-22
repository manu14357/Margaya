import { describe, expect, it } from "vitest";
import {
  isValueOf,
  parseCurrency,
  parseDate,
  parseDays,
  parseNumber,
  parseValue,
} from "../../../apps/api/src/ai-extract/values";

describe("numbers as printed", () => {
  it.each([
    ["1,234.50", ".", "1234.5"],
    ["1.234,50 €", ",", "1234.5"],
    ["1 234,50", ",", "1234.5"],
    ["12'500.00", ".", "12500"],
    ["1,23,456.00", ".", "123456"],
    ["$ 0.125", ".", "0.125"],
    ["0,125", "unknown", "0.125"],
    ["12,5", "unknown", "12.5"],
    ["10 EA", "unknown", "10"],
    ["(12.00)", ".", "-12"],
    ["45.10-", ".", "-45.1"],
    ["-7", ".", "-7"],
    ["120.00 CR", ".", "-120"],
    ["1.234.567", ",", "1234567"],
    ["१२३.५", ".", "123.5"],
    ["٣٫٥", "unknown", "3.5"],
    ["000", ".", "0"],
  ] as const)("reads %s", (printed, mark, value) => {
    expect(parseNumber(printed, mark)).toEqual({ value, problem: null });
  });

  it("asks the document whether 1,250 is a thousand", () => {
    expect(parseNumber("1,250", ".").value).toBe("1250");
    expect(parseNumber("1,250", ",").value).toBe("1.25");
    expect(parseNumber("1,250", "unknown")).toEqual({
      value: null,
      problem: "ambiguous",
    });
  });

  it.each(["", "n/a", "2x5", "1,2,3.4.5", "12.34.56,7,8"])(
    "leaves %s empty",
    (printed) => {
      expect(parseNumber(printed, ".").value).toBeNull();
    },
  );
});

describe("dates as printed", () => {
  it.each([
    ["2026-03-04", "unknown", "2026-03-04"],
    ["04.03.2026", "dmy", "2026-03-04"],
    ["03/04/2026", "mdy", "2026-03-04"],
    ["25/12/26", "unknown", "2026-12-25"],
    ["12/25/2026", "unknown", "2026-12-25"],
    ["05/05/2026", "unknown", "2026-05-05"],
    ["26.03.04", "ymd", "2026-03-04"],
    ["22 Dec 2026", "unknown", "2026-12-22"],
    ["Dec 22, 2026", "unknown", "2026-12-22"],
    ["22-Dec-26", "unknown", "2026-12-22"],
    ["22. März 2026", "unknown", "2026-03-22"],
    ["22 août 2026", "unknown", "2026-08-22"],
    ["22 декабря 2026 г.", "unknown", "2026-12-22"],
    ["2026年3月4日", "unknown", "2026-03-04"],
    ["20260304", "unknown", "2026-03-04"],
  ] as const)("reads %s", (printed, order, value) => {
    expect(parseDate(printed, order)).toEqual({ value, problem: null });
  });

  it("does not choose between two readings of 3/4/2026", () => {
    expect(parseDate("3/4/2026", "unknown")).toEqual({
      value: null,
      problem: "ambiguous",
    });
  });

  it.each(["31/02/2026", "Net 30", "soon"])("leaves %s empty", (printed) => {
    expect(parseDate(printed, "dmy").value).toBeNull();
  });
});

describe("currencies, lead times and percents", () => {
  it("reads codes and signs that mean one currency", () => {
    expect(parseCurrency("Total EUR").value).toBe("EUR");
    expect(parseCurrency("€").value).toBe("EUR");
    expect(parseCurrency("US$").value).toBe("USD");
    expect(parseCurrency("$")).toEqual({ value: null, problem: "ambiguous" });
    expect(parseCurrency("NET").value).toBeNull();
  });

  it("turns lead times into days", () => {
    expect(parseDays("3-4 weeks").value).toBe("28");
    expect(parseDays("10 days").value).toBe("10");
    expect(parseDays("10 working days").value).toBe("14");
    expect(parseDays("2 Wochen").value).toBe("14");
    expect(parseDays("in stock").value).toBeNull();
  });

  it("refuses a percent over 100", () => {
    const conventions = { dateOrder: "dmy", decimalMark: "." } as const;
    expect(parseValue("percent", "19 %", conventions).value).toBe("19");
    expect(parseValue("percent", "190 %", conventions).value).toBeNull();
  });

  it("checks reviewed values by their type", () => {
    expect(isValueOf("date", "2026-02-30")).toBe(false);
    expect(isValueOf("number", "12.50")).toBe(true);
    expect(isValueOf("number", "12,50")).toBe(false);
    expect(isValueOf("currency", "eur")).toBe(false);
  });
});
