import { describe, expect, it } from "vitest";
import { numberText, typedNumber } from "./typed-number";

describe("typedNumber", () => {
  it("reads both ways of writing decimals and thousands", () => {
    for (const [text, english, german] of [
      ["1,000", 1000, 1],
      ["1.000", 1, 1000],
      ["12,5", 12.5, 12.5],
      ["12.5", 12.5, 12.5],
      ["1,234.50", 1234.5, 1234.5],
      ["1.234,50", 1234.5, 1234.5],
      ["1,234,567", 1234567, 1234567],
      ["€ 12,5", 12.5, 12.5],
      ["-3 %", -3, -3],
      ["1 000", 1000, 1000],
      [".5", 0.5, 0.5],
      ["1e3", 1000, 1000],
    ] as const) {
      expect(typedNumber(text, "en-US"), `${text} en`).toBe(english);
      expect(typedNumber(text, "de-DE"), `${text} de`).toBe(german);
    }
  });

  it("reads its own text back", () => {
    for (const value of [1.234, -0.0001, 1e21, 1234.5, 0]) {
      for (const locale of ["en-US", "de-DE", "fr-FR"]) {
        expect(typedNumber(numberText(value, locale), locale)).toBe(value);
      }
    }
  });

  it("refuses what isn't one number", () => {
    for (const text of ["", "abc", "1-2", "12 pcs", "1,2,3", "1e999", "--1"]) {
      expect(typedNumber(text, "en-US"), text).toBeNull();
    }
  });
});
