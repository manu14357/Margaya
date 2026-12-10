import { describe, expect, it } from "vitest";
import { typedDecimal } from "./typed-decimal";

describe("typedDecimal", () => {
  it("takes a decimal comma in any language", () => {
    expect(typedDecimal(" 2,5 ", "en-US")).toBe("2.5");
    expect(typedDecimal("0,125", "en-US")).toBe("0.125");
    expect(typedDecimal("2.5", "de-DE")).toBe("2.5");
    expect(typedDecimal("", "de-DE")).toBe("");
  });

  it("never turns a thousand into one", () => {
    expect(typedDecimal("1,000", "en-US")).toBe("1,000");
    expect(typedDecimal("1,000,000", "en-US")).toBe("1,000,000");
    expect(typedDecimal("12,125", "de-DE")).toBe("12.125");
  });
});
