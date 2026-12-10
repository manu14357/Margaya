import { describe, expect, it } from "vitest";
import { DEFAULT_LABELS } from "../labels";
import { formatModelMeasure, formatModelSize } from "./model-panels";

describe("formatModelSize", () => {
  it("shows millimetres with fewer decimals as values grow", () => {
    expect(formatModelSize([10, 10, 10], "mm", "en-US")).toBe("10 × 10 × 10");
    expect(formatModelSize([0.125, 152.35, 2400.4], "mm", "en-US")).toBe(
      "0.13 × 152.4 × 2,400",
    );
  });

  it("converts to inches", () => {
    expect(formatModelSize([25.4, 254, 2540], "in", "en-US")).toBe(
      "1 × 10 × 100",
    );
    expect(formatModelSize([10, 10, 10], "in", "en-US")).toBe(
      "0.394 × 0.394 × 0.394",
    );
  });
});

describe("formatModelMeasure", () => {
  const text = (value: number, power: 2 | 3, unit: "mm" | "in" = "mm") =>
    formatModelMeasure(value, power, unit, DEFAULT_LABELS, "en-US");

  it("keeps small values in millimetres and moves large ones up", () => {
    expect(text(600, 2)).toBe("600 mm²");
    expect(text(141_055.38, 2)).toBe("1,411 cm²");
    expect(text(6_000_000_000, 2)).toBe("6,000 m²");
    expect(text(946.1, 3)).toBe("946.1 mm³");
    expect(text(764_430, 3)).toBe("764.4 cm³");
  });

  it("stays in inches when asked", () => {
    expect(text(645.16, 2, "in")).toBe("1 in²");
    expect(text(16_387.064, 3, "in")).toBe("1 in³");
  });
});
