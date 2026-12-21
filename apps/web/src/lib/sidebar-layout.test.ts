import { describe, expect, it } from "vitest";
import {
  completeOrder,
  DEFAULT_SIDEBAR_LAYOUT,
  isDefaultSidebarLayout,
  mergeVisibleOrder,
  moveItem,
  resolveSidebarLayout,
  visiblePanelSections,
  visibleRailItems,
} from "./sidebar-layout";

describe("sidebar layout", () => {
  it("shows the default layout when nothing is saved", () => {
    expect(resolveSidebarLayout(null)).toEqual(DEFAULT_SIDEBAR_LAYOUT);
    expect(visibleRailItems(null)).toEqual([
      "home",
      "inbox",
      "my-work",
      "projects",
      "pages",
      "whiteboards",
      "analytics",
      "quality",
      "maintenance",
      "costing",
      "items",
      "inventory",
      "purchasing",
      "lots",
      "production",
      "scheduling",
      "planning",
      "sales",
      "service",
      "people",
      "training",
    ]);
    expect(visiblePanelSections(undefined)).toEqual([
      "views",
      "favorites",
      "projects",
    ]);
  });

  it("completes a partial order and drops unknown items", () => {
    expect(
      completeOrder(
        ["pages", "nope", "home", "pages"],
        ["home", "inbox", "pages"],
      ),
    ).toEqual(["pages", "home", "inbox"]);
  });

  it("applies the user's order and hidden items", () => {
    const layout = {
      railOrder: ["projects" as const, "home" as const],
      railHidden: ["inbox" as const, "analytics" as const],
      panelOrder: ["projects" as const],
      panelHidden: ["views" as const],
    };
    expect(visibleRailItems(layout)).toEqual([
      "projects",
      "home",
      "my-work",
      "pages",
      "whiteboards",
      "quality",
      "maintenance",
      "costing",
      "items",
      "inventory",
      "purchasing",
      "lots",
      "production",
      "scheduling",
      "planning",
      "sales",
      "service",
      "people",
      "training",
    ]);
    expect(visiblePanelSections(layout)).toEqual(["projects", "favorites"]);
  });

  it("never hides Home", () => {
    expect(
      visibleRailItems({
        ...DEFAULT_SIDEBAR_LAYOUT,
        railHidden: ["home"],
      }),
    ).toContain("home");
  });

  it("keeps a module's place and hidden state across saves without it", () => {
    // Saved before modules existed: they follow in the default order.
    expect(
      resolveSidebarLayout({ railOrder: ["analytics", "home"] }).railOrder,
    ).toEqual([
      "analytics",
      "home",
      "inbox",
      "my-work",
      "projects",
      "pages",
      "whiteboards",
      "quality",
      "maintenance",
      "costing",
      "items",
      "inventory",
      "purchasing",
      "lots",
      "production",
      "scheduling",
      "planning",
      "sales",
      "service",
      "people",
      "training",
    ]);
    // An unknown id (a module removed in a later version) is dropped.
    const layout = resolveSidebarLayout({
      railOrder: ["costing", "retired-module", "home"] as never,
      railHidden: ["maintenance", "retired-module"] as never,
    });
    expect(layout.railOrder[0]).toBe("costing");
    expect(layout.railOrder).not.toContain("retired-module");
    expect(layout.railHidden).toEqual(["maintenance"]);
  });

  it("reorders the shown items and leaves the rest in place", () => {
    const full = ["home", "inbox", "quality", "analytics", "costing"] as const;
    // Quality and Costing are off: the dialog showed only three items.
    expect(mergeVisibleOrder(full, ["analytics", "home", "inbox"])).toEqual([
      "analytics",
      "home",
      "quality",
      "inbox",
      "costing",
    ]);
    expect(mergeVisibleOrder(full, [...full])).toEqual([...full]);
    // A newly shown item that the full order lacks goes last.
    expect(mergeVisibleOrder(["home"], ["quality", "home"])).toEqual([
      "quality",
      "home",
    ]);
  });

  it("moves items within bounds", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, -5)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });

  it("recognises a layout that matches the default", () => {
    expect(isDefaultSidebarLayout(DEFAULT_SIDEBAR_LAYOUT)).toBe(true);
    expect(
      isDefaultSidebarLayout({
        ...DEFAULT_SIDEBAR_LAYOUT,
        panelHidden: ["views"],
      }),
    ).toBe(false);
  });
});
