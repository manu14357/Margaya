import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {}, schema: {} }));

const { warrantyEnd, warrantyOn } = await import(
  "../../apps/api/src/service-unit/service"
);
const { assetCodeOf } = await import("../../apps/api/src/service-unit/asset");

describe("unit warranty", () => {
  it("ends the same day months later, or on the last day of a short month", () => {
    expect(warrantyEnd("2026-01-15", 12)).toBe("2027-01-15");
    expect(warrantyEnd("2026-01-31", 1)).toBe("2026-02-28");
    expect(warrantyEnd("2027-11-30", 3)).toBe("2028-02-29");
    expect(warrantyEnd("2026-05-01", 0)).toBeNull();
  });

  it("covers a day through its last day, labour and parts apart", () => {
    const unit = {
      labourWarrantyEnds: "2026-12-31",
      partsWarrantyEnds: null,
    };
    expect(warrantyOn(unit, "2026-12-31")).toEqual({
      labour: true,
      parts: false,
    });
    expect(warrantyOn(unit, "2027-01-01")).toEqual({
      labour: false,
      parts: false,
    });
  });
});

describe("a unit's asset code", () => {
  it("comes from the serial number, else the name, in label characters", () => {
    expect(assetCodeOf({ serialNumber: "SN 10/2 ä", name: "Pump" })).toBe(
      "SN-10/2-a",
    );
    expect(assetCodeOf({ serialNumber: null, name: "  Line #2 " })).toBe(
      "Line-2",
    );
    expect(assetCodeOf({ serialNumber: null, name: "***" })).toBe("UNIT");
  });
});
