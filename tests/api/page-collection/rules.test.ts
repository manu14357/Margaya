import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

import {
  hasRules,
  normalizeRules,
  rulesCondition,
} from "../../../apps/api/src/page-collection/controllers";
import {
  createPageCollectionBody,
  updatePageCollectionBody,
} from "../../../apps/api/src/page-collection/schema";

describe("collection rules", () => {
  it("drops empty lists, duplicates and a lone tag mode", () => {
    expect(
      normalizeRules({
        tagIds: ["a", "a", "b"],
        createdByIds: [],
        projectIds: ["p"],
        tagMode: "any",
      }),
    ).toEqual({ tagIds: ["a", "b"], projectIds: ["p"] });
    expect(normalizeRules({ tagMode: "all" })).toEqual({});
    expect(normalizeRules({ tagIds: ["a"], tagMode: "all" })).toEqual({
      tagIds: ["a"],
      tagMode: "all",
    });
    expect(normalizeRules(null)).toEqual({});
  });

  it("knows when a collection has rules", () => {
    expect(hasRules({})).toBe(false);
    expect(hasRules({ tagIds: [] })).toBe(false);
    expect(hasRules({ updatedWithinDays: 7 })).toBe(true);
    expect(hasRules({ createdByIds: ["u1"] })).toBe(true);
  });

  it("builds no condition without rules", () => {
    expect(rulesCondition({})).toBeNull();
    expect(rulesCondition({ tagIds: ["a"] })).not.toBeNull();
  });
});

describe("collection request schemas", () => {
  it("accepts a name with rules and manual pages", () => {
    const parsed = createPageCollectionBody.parse({
      name: "  Specs ",
      rules: { tagIds: ["t1"], updatedWithinDays: 30 },
      includedPageIds: ["p1"],
    });
    expect(parsed.name).toBe("Specs");
  });

  it("rejects unknown rule fields, empty names and bad day counts", () => {
    expect(
      createPageCollectionBody.safeParse({
        name: "x",
        rules: { owner: "u1" },
      }).success,
    ).toBe(false);
    expect(createPageCollectionBody.safeParse({ name: "  " }).success).toBe(
      false,
    );
    expect(
      createPageCollectionBody.safeParse({
        name: "x",
        rules: { updatedWithinDays: 0 },
      }).success,
    ).toBe(false);
  });

  it("needs at least one field on update", () => {
    expect(updatePageCollectionBody.safeParse({}).success).toBe(false);
    expect(
      updatePageCollectionBody.safeParse({ excludedPageIds: [] }).success,
    ).toBe(true);
  });
});
