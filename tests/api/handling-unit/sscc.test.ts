import { describe, expect, it } from "vitest";
import {
  buildSscc,
  gs1CheckDigit,
  isValidSscc,
  serialCapacity,
} from "../../../apps/api/src/handling-unit/sscc";

describe("SSCC numbers", () => {
  it("computes the GS1 check digit", () => {
    // The example number of the GS1 general specifications.
    expect(gs1CheckDigit("10614141234567890")).toBe("8");
    expect(isValidSscc("106141412345678908")).toBe(true);
    expect(isValidSscc("106141412345678907")).toBe(false);
    expect(isValidSscc("10614141234567890")).toBe(false);
  });

  it("builds 18 digits from the prefix and the serial", () => {
    expect(buildSscc("0614141", 42)).toMatch(/^00614141000000042\d$/);
    for (const prefix of ["061414", "061414123456", null]) {
      const number = buildSscc(prefix, 7);
      expect(number).toHaveLength(18);
      expect(isValidSscc(number)).toBe(true);
    }
  });

  it("refuses a bad prefix and a serial that doesn't fit", () => {
    expect(() => buildSscc("12", 1)).toThrow();
    expect(() => buildSscc("0614141", 0)).toThrow();
    expect(serialCapacity("061414123456")).toBe(10_000);
    expect(() => buildSscc("061414123456", 10_000)).toThrow();
    expect(buildSscc("061414123456", 9_999)).toHaveLength(18);
  });
});
