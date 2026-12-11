import { describe, expect, it, vi } from "vitest";

// What decides about a lot, without a database: when it expires, and what a
// new one must carry.
vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));

import type { StockItem } from "../../apps/api/src/inventory/catalog";
import {
  addDays,
  cleanProperties,
  expiryOf,
  isCalendarDay,
  isExpired,
  type LotDetails,
  type LotProperty,
  newLotProblems,
} from "../../apps/api/src/lot/rules";

const item = { id: "i1", number: "B-1", revision: "" } as StockItem;
const property = (
  id: string,
  type: LotProperty["type"],
  more: Partial<LotProperty> = {},
): LotProperty => ({
  id,
  label: id,
  type,
  options: [],
  required: false,
  position: 0,
  ...more,
});

describe("expiry", () => {
  it("counts a fixed shelf life from the day it was made, else received", () => {
    const fixed = { shelfLifeMode: "fixed", shelfLifeDays: 30 } as const;
    expect(expiryOf(fixed, {}, "2026-01-31")).toBe("2026-03-02");
    expect(
      expiryOf(fixed, { manufacturedOn: "2026-01-01" }, "2026-01-31"),
    ).toBe("2026-01-31");
    expect(expiryOf(fixed, { expiresOn: "2027-01-01" }, "2026-01-31")).toBe(
      "2027-01-01",
    );
    expect(
      expiryOf(
        { shelfLifeMode: "none", shelfLifeDays: null },
        {},
        "2026-01-31",
      ),
    ).toBeNull();
  });

  it("keeps a lot good through its expiry date", () => {
    expect(isExpired("2026-05-01", "2026-05-01")).toBe(false);
    expect(isExpired("2026-05-01", "2026-05-02")).toBe(true);
    expect(isExpired(null, "2026-05-02")).toBe(false);
  });

  it("knows real days only", () => {
    expect(isCalendarDay("2028-02-29")).toBe(true);
    expect(isCalendarDay("2027-02-29")).toBe(false);
    expect(isCalendarDay("1 May")).toBe(false);
    expect(addDays("2028-02-28", 2)).toBe("2028-03-01");
  });
});

describe("newLotProblems", () => {
  const codes = (
    lot: LotDetails,
    properties: LotProperty[] = [],
    shelfLifeMode: "none" | "on_receipt" = "none",
  ) =>
    newLotProblems(item, { shelfLifeMode }, properties, lot).map(
      (problem) => problem.code,
    );

  it("asks for the expiry date only when the item wants it typed", () => {
    expect(codes({})).toEqual([]);
    expect(codes({}, [], "on_receipt")).toEqual(["lot_expiry_missing"]);
    expect(codes({ expiresOn: "2027-01-01" }, [], "on_receipt")).toEqual([]);
  });

  it("refuses days that are none, or in the wrong order", () => {
    expect(codes({ expiresOn: "2027-13-01" })).toEqual(["lot_date_invalid"]);
    expect(
      codes({ expiresOn: "2026-01-01", manufacturedOn: "2026-02-01" }),
    ).toEqual(["lot_expires_before_made"]);
  });

  it("checks each property against its type", () => {
    const heat = property("heat", "text", { required: true });
    const grade = property("grade", "select", { options: ["A", "B"] });
    const weight = property("weight", "number");
    expect(codes({}, [heat, grade])).toEqual(["lot_property_missing"]);
    expect(codes({ properties: { heat: "" } }, [heat])).toEqual([
      "lot_property_missing",
    ]);
    expect(
      codes({ properties: { heat: "H1", grade: "C", weight: "3" } }, [
        heat,
        grade,
        weight,
      ]),
    ).toEqual(["lot_property_invalid", "lot_property_invalid"]);
    expect(
      codes({ properties: { heat: "H1", grade: "B", weight: 3 } }, [
        heat,
        grade,
        weight,
      ]),
    ).toEqual([]);
  });

  it("keeps only the item's properties, without empty texts", () => {
    expect(
      cleanProperties([property("heat", "text"), property("ok", "boolean")], {
        heat: "  ",
        ok: false,
        other: "x",
      }),
    ).toEqual({ ok: false });
  });
});
