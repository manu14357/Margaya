import { describe, expect, it } from "vitest";
import {
  childrenSpill,
  clusterOverflow,
  densityForWidth,
  nextTopBarDensity,
  TOP_BAR_COMPACT_WIDTH,
  TOP_BAR_TIGHT_WIDTH,
} from "./top-bar-density";

describe("densityForWidth", () => {
  it("starts full, compact, then tight as the bar narrows", () => {
    expect(densityForWidth(1200)).toBe("full");
    expect(densityForWidth(TOP_BAR_COMPACT_WIDTH)).toBe("full");
    expect(densityForWidth(TOP_BAR_COMPACT_WIDTH - 1)).toBe("compact");
    expect(densityForWidth(TOP_BAR_TIGHT_WIDTH)).toBe("compact");
    expect(densityForWidth(TOP_BAR_TIGHT_WIDTH - 1)).toBe("tight");
  });
});

describe("nextTopBarDensity", () => {
  it("follows the width while nothing overflows", () => {
    expect(
      nextTopBarDensity({ current: "full", width: 900, overflow: 0, needs: {} })
        .density,
    ).toBe("full");
    expect(
      nextTopBarDensity({ current: "full", width: 400, overflow: 0, needs: {} })
        .density,
    ).toBe("compact");
    expect(
      nextTopBarDensity({
        current: "tight",
        width: 900,
        overflow: 0,
        needs: {},
      }).density,
    ).toBe("full");
  });

  it("steps denser on overflow and remembers what the roomier one needs", () => {
    const first = nextTopBarDensity({
      current: "full",
      width: 700,
      overflow: 120.4,
      needs: {},
    });
    expect(first.density).toBe("compact");
    expect(first.needs.full).toBe(821);

    // Still narrower than full needs: stays compact without flickering.
    expect(
      nextTopBarDensity({
        current: "compact",
        width: 800,
        overflow: 0,
        needs: first.needs,
      }).density,
    ).toBe("compact");

    // Wide enough again: back to full.
    expect(
      nextTopBarDensity({
        current: "compact",
        width: 821,
        overflow: 0,
        needs: first.needs,
      }).density,
    ).toBe("full");
  });

  it("goes tight when even the compact bar overflows", () => {
    const result = nextTopBarDensity({
      current: "compact",
      width: 420,
      overflow: 30,
      needs: { full: 900 },
    });
    expect(result.density).toBe("tight");
    expect(result.needs).toEqual({ full: 900, compact: 450 });
  });

  it("ignores sub-pixel overflow and never goes past tight", () => {
    expect(
      nextTopBarDensity({ current: "full", width: 700, overflow: 1, needs: {} })
        .density,
    ).toBe("full");
    const tight = nextTopBarDensity({
      current: "tight",
      width: 200,
      overflow: 80,
      needs: {},
    });
    expect(tight.density).toBe("tight");
    expect(tight.needs).toEqual({});
  });
});

describe("childrenSpill", () => {
  function box(left: number, right: number, children: HTMLElement[] = []) {
    const element = document.createElement("div");
    element.getBoundingClientRect = () =>
      ({ left, right, width: right - left }) as DOMRect;
    element.append(...children);
    return element;
  }

  it("counts actions packed at the end that spill over the start edge", () => {
    // 238px of room, 308px of page actions pushed left over the search field.
    const actions = box(570, 808, [box(451, 483), box(500, 808)]);
    expect(childrenSpill(actions)).toBe(119);
  });

  it("is zero while every child fits, and ignores hidden children", () => {
    expect(childrenSpill(box(570, 808, [box(600, 808), box(0, 0)]))).toBe(0);
    expect(childrenSpill(null)).toBe(0);
  });
});

describe("clusterOverflow", () => {
  // A bar 968px wide whose end padding keeps clear of the desktop window
  // buttons: its content box ends at 1130px.
  function bar(direction: "ltr" | "rtl" = "ltr") {
    const element = document.createElement("header");
    element.style.paddingLeft = "12px";
    element.style.paddingRight = "150px";
    element.style.direction = direction;
    element.getBoundingClientRect = () =>
      ({ left: 312, right: 1280, width: 968 }) as DOMRect;
    return element;
  }
  function cluster(left: number, right: number) {
    const element = document.createElement("div");
    element.getBoundingClientRect = () =>
      ({ left, right, width: right - left }) as DOMRect;
    return element;
  }

  it("counts actions that run into the bar's end padding", () => {
    // The padding is not scrollable overflow, so scrollWidth misses this.
    expect(clusterOverflow(bar(), cluster(778, 1156))).toBe(26);
  });

  it("is zero while the actions end inside the content box", () => {
    expect(clusterOverflow(bar(), cluster(700, 1130))).toBe(0);
    expect(clusterOverflow(bar(), null)).toBe(0);
  });

  it("measures from the start edge in right-to-left layouts", () => {
    expect(clusterOverflow(bar("rtl"), cluster(300, 600))).toBe(24);
  });
});
