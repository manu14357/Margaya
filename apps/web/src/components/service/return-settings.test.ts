import { describe, expect, it, vi } from "vitest";

// The settings UI pulls in the app shell, which reads the build version.
vi.hoisted(() => vi.stubGlobal("__APP_VERSION__", "test"));

import {
  isFeePercent,
  MAX_RETURN_REASONS,
  withReason,
} from "./return-settings";

describe("the restocking fee", () => {
  it("takes a percent from 0 to 100 with up to two decimals", () => {
    for (const ok of ["0", "15", "12.5", "99.99", "100"]) {
      expect(isFeePercent(ok)).toBe(true);
    }
    for (const wrong of ["", "-1", "101", "1.234", "abc", "100.01"]) {
      expect(isFeePercent(wrong)).toBe(false);
    }
  });
});

describe("the reasons list", () => {
  it("adds a new reason once, trimmed", () => {
    expect(withReason(["Wrong part"], "  Arrived damaged ")).toEqual([
      "Wrong part",
      "Arrived damaged",
    ]);
    expect(withReason(["Wrong part"], "wrong PART")).toBeNull();
    expect(withReason([], "   ")).toBeNull();
    expect(withReason([], "x".repeat(121))).toBeNull();
  });

  it("stops at the most the list holds", () => {
    const full = Array.from({ length: MAX_RETURN_REASONS }, (_, i) => `R${i}`);
    expect(withReason(full, "One more")).toBeNull();
  });
});
