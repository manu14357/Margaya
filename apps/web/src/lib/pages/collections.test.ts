import { describe, expect, it } from "vitest";
import { isManuallyIncluded, withManualPage, withoutPage } from "./collections";

const collection = { includedPageIds: ["p1"], excludedPageIds: ["p9"] };

describe("collection membership", () => {
  it("adds a page by hand and takes it off the left-out list", () => {
    expect(withManualPage(collection, "p9", true)).toEqual({
      includedPageIds: ["p1", "p9"],
      excludedPageIds: [],
    });
    expect(isManuallyIncluded(collection, "p1")).toBe(true);
  });

  it("removes a hand-added page from the manual list", () => {
    expect(withoutPage(collection, "p1")).toEqual({
      includedPageIds: [],
      excludedPageIds: ["p9"],
    });
  });

  it("leaves a rule-matched page out", () => {
    expect(withoutPage(collection, "p2")).toEqual({
      excludedPageIds: ["p9", "p2"],
    });
  });
});
