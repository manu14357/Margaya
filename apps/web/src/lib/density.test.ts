import { afterEach, describe, expect, it } from "vitest";
import {
  applyDensity,
  DEFAULT_DENSITY,
  densityAttribute,
  isDensity,
  resolveDensity,
} from "./density";

afterEach(() => {
  delete document.documentElement.dataset.density;
});

describe("resolveDensity", () => {
  it("follows the account when the device switch is off", () => {
    expect(resolveDensity("floor", false)).toBe("floor");
    expect(resolveDensity("standard", false)).toBe("standard");
  });

  it("lets the device switch force the floor layout", () => {
    expect(resolveDensity("standard", true)).toBe("floor");
    expect(resolveDensity(undefined, true)).toBe("floor");
  });

  it("falls back to the standard layout for unknown values", () => {
    expect(resolveDensity("huge", false)).toBe(DEFAULT_DENSITY);
    expect(resolveDensity(undefined, "yes")).toBe(DEFAULT_DENSITY);
    expect(DEFAULT_DENSITY).toBe("standard");
  });
});

describe("isDensity", () => {
  it("accepts only the known densities", () => {
    expect(isDensity("floor")).toBe(true);
    expect(isDensity("standard")).toBe(true);
    expect(isDensity("compact")).toBe(false);
    expect(isDensity(null)).toBe(false);
  });
});

describe("applyDensity", () => {
  it("marks <html> only for the floor layout", () => {
    expect(densityAttribute("standard")).toBeNull();
    applyDensity("floor");
    expect(document.documentElement.dataset.density).toBe("floor");
    applyDensity("standard");
    expect(document.documentElement.hasAttribute("data-density")).toBe(false);
  });
});
