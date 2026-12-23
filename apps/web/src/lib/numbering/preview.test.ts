import { describe, expect, it } from "vitest";
import { isoWeek, isValidTemplate, previewNumber } from "./preview";

describe("numbering preview", () => {
  it("pads the counter but never cuts it", () => {
    const format = { prefix: "QI-", suffix: "", padding: 4 };
    expect(previewNumber(format, 42)).toBe("QI-0042");
    expect(previewNumber(format, 123456)).toBe("QI-123456");
  });

  it("uses the ISO week's year around New Year when only {ww} is used", () => {
    expect(isoWeek(2027, 1, 1)).toEqual({ week: 53, year: 2026 });
    const at = new Date(2027, 0, 1);
    expect(
      previewNumber({ prefix: "{yyyy}-W{ww}-", suffix: "", padding: 3 }, 7, at),
    ).toBe("2026-W53-007");
    expect(
      previewNumber({ prefix: "{yyyy}{mm}-", suffix: "", padding: 3 }, 7, at),
    ).toBe("202701-007");
  });

  it("fills {site} and the suffix", () => {
    expect(
      previewNumber(
        { prefix: "{site}-", suffix: "/{yy}", padding: 2 },
        3,
        new Date(2026, 5, 9),
        "PLANT1",
      ),
    ).toBe("PLANT1-03/26");
  });

  it("refuses unknown tokens and stray braces", () => {
    expect(isValidTemplate("MO-{yyyy}-")).toBe(true);
    expect(isValidTemplate("MO-{year}-")).toBe(false);
    expect(isValidTemplate("MO-{")).toBe(false);
    expect(isValidTemplate("x".repeat(33))).toBe(false);
  });
});
