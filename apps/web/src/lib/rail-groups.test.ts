import { describe, expect, it } from "vitest";
import {
  groupRailDestinations,
  orderRailDestinations,
  railGroupOf,
} from "./rail-groups";

describe("rail groups", () => {
  it("keeps the work tools and Costing in the work group", () => {
    expect(railGroupOf("home")).toBe("work");
    expect(railGroupOf("costing")).toBe("work");
    expect(railGroupOf("production")).toBe("make");
    expect(railGroupOf("lots")).toBe("stock");
    expect(railGroupOf("service")).toBe("sell");
  });

  it("puts work first, then the plant groups in their fixed order", () => {
    const { sections, showHeadings } = groupRailDestinations([
      "people",
      "home",
      "inventory",
      "production",
      "projects",
      "items",
      "sales",
    ]);
    expect(sections.map((section) => section.group)).toEqual([
      "work",
      "make",
      "stock",
      "sell",
      "people",
    ]);
    // The person's own order holds inside a group.
    expect(sections[1].items).toEqual(["production", "items"]);
    expect(showHeadings).toBe(true);
  });

  it("shows no heading with one plant group or none", () => {
    expect(groupRailDestinations(["home", "quality"]).showHeadings).toBe(false);
    expect(
      groupRailDestinations(["home", "projects", "costing"]).showHeadings,
    ).toBe(false);
    expect(
      groupRailDestinations(["home", "items", "production"]).showHeadings,
    ).toBe(false);
  });

  it("orders a flat list the same way", () => {
    expect(orderRailDestinations(["sales", "home", "items", "pages"])).toEqual([
      "home",
      "pages",
      "items",
      "sales",
    ]);
  });
});
