import { describe, expect, it } from "vitest";
import {
  LABEL_SHEETS,
  labelCodeSize,
  labelSheet,
  MAX_LABEL_COPIES,
  MAX_LABELS_PER_PRINT,
  paginateLabels,
  sheetMargins,
} from "./labels";
import type { QrLabel } from "./targets";

const label = (id: string): QrLabel => ({
  id,
  url: `https://example.test/${id}`,
  title: id,
});

describe("label sheets", () => {
  it("fits every grid on its paper", () => {
    for (const sheet of LABEL_SHEETS) {
      const width =
        sheet.columns * sheet.labelWidth + (sheet.columns - 1) * sheet.gapX;
      const height =
        sheet.rows * sheet.labelHeight + (sheet.rows - 1) * sheet.gapY;
      expect(width).toBeLessThanOrEqual(sheet.pageWidth);
      expect(height).toBeLessThanOrEqual(sheet.pageHeight);
    }
  });

  it("centres the grid on the page", () => {
    const sheet = labelSheet("a4-3x7");
    const { left, top } = sheetMargins(sheet);
    expect(left).toBeCloseTo((210 - (3 * 63.5 + 2 * 2.5)) / 2);
    expect(top).toBeCloseTo((297 - 7 * 38.1) / 2);
  });

  it("falls back to the default sheet for an unknown id", () => {
    expect(labelSheet("nope").id).toBe("a4-3x7");
  });

  it("leaves room for the title lines and never goes under 15 mm", () => {
    const small = labelSheet("a4-3x7");
    expect(labelCodeSize(small, 1)).toBeLessThan(small.labelHeight);
    expect(labelCodeSize(small, 2)).toBeLessThan(labelCodeSize(small, 1));
    expect(labelCodeSize({ ...small, labelHeight: 10 }, 2)).toBe(15);
    const big = labelSheet("a4-1");
    expect(labelCodeSize(big)).toBeLessThanOrEqual(big.labelWidth - 6);
  });
});

describe("paginateLabels", () => {
  const sheet = labelSheet("a4-2x4");

  it("returns no pages when nothing is chosen", () => {
    expect(paginateLabels([], sheet)).toEqual([]);
    expect(paginateLabels([], sheet, { skip: 3 })).toEqual([]);
  });

  it("repeats each label in a row and pads the last page", () => {
    const pages = paginateLabels([label("a"), label("b")], sheet, {
      copies: 3,
    });
    expect(pages).toHaveLength(1);
    expect(pages[0]?.map((cell) => cell?.id ?? null)).toEqual([
      "a",
      "a",
      "a",
      "b",
      "b",
      "b",
      null,
      null,
    ]);
  });

  it("skips used positions on the first sheet and flows onto the next", () => {
    const pages = paginateLabels([label("a")], sheet, { copies: 4, skip: 6 });
    expect(pages).toHaveLength(2);
    expect(pages[0]?.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(pages[0]?.slice(6).map((cell) => cell?.id)).toEqual(["a", "a"]);
    expect(pages[1]?.filter(Boolean)).toHaveLength(2);
  });

  it("keeps copies and skip inside their limits", () => {
    const many = paginateLabels([label("a")], sheet, { copies: 1000 });
    expect(many.flat().filter(Boolean)).toHaveLength(MAX_LABEL_COPIES);
    const skipped = paginateLabels([label("a")], sheet, { skip: 99 });
    expect(skipped[0]?.filter((cell) => cell === null)).toHaveLength(7);
    const none = paginateLabels([label("a")], sheet, { copies: 0, skip: -2 });
    expect(none[0]?.[0]?.id).toBe("a");
  });

  it("stops at one print run's worth of labels", () => {
    const labels = Array.from({ length: 20 }, (_, index) => label(`l${index}`));
    const pages = paginateLabels(labels, sheet, { copies: 50 });
    expect(pages.flat().filter(Boolean)).toHaveLength(MAX_LABELS_PER_PRINT);
  });
});
