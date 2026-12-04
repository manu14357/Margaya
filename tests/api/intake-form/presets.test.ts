import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const { applyPresetValues, cleanPresetValues, publicPreset } = await import(
  "../../../apps/api/src/intake-form/presets"
);

const fields = [
  {
    id: "asset",
    name: "Asset",
    type: "text" as const,
    options: null,
    required: true,
  },
  {
    id: "area",
    name: "Area",
    type: "dropdown" as const,
    options: ["Press shop", "Dock"],
    required: false,
  },
  {
    id: "count",
    name: "Count",
    type: "number" as const,
    options: null,
    required: false,
  },
];

const preset = (
  values: Record<string, string>,
  lockedFieldIds: string[] = [],
) => ({
  id: "p1",
  projectId: "proj",
  name: "Press 4",
  values,
  lockedFieldIds,
  createdBy: null,
  createdAt: new Date(),
  updatedAt: new Date(),
});

describe("cleanPresetValues", () => {
  it("keeps valid values of the form's fields and drops blanks", () => {
    expect(
      cleanPresetValues(
        fields,
        { asset: " Press 4 ", area: "Press shop", count: "" },
        ["asset"],
      ),
    ).toEqual({
      values: { asset: "Press 4", area: "Press shop" },
      lockedFieldIds: ["asset"],
    });
  });

  it("refuses fields not on the form and values the form would refuse", () => {
    expect(() => cleanPresetValues(fields, { other: "x" }, [])).toThrow(
      "isn't on the form",
    );
    expect(() => cleanPresetValues(fields, { area: "Roof" }, [])).toThrow();
    expect(() => cleanPresetValues(fields, { count: "many" }, [])).toThrow();
    expect(() =>
      cleanPresetValues(fields, { asset: "x".repeat(1_001) }, []),
    ).toThrow();
  });

  it("locks only prefilled fields", () => {
    expect(() =>
      cleanPresetValues(fields, { asset: "Press 4" }, ["area"]),
    ).toThrow("Only a prefilled field can be locked");
  });
});

describe("public prefill", () => {
  it("shows only values that still fit the form", () => {
    expect(
      publicPreset(
        fields,
        preset({ asset: "Press 4", area: "Removed option", gone: "x" }, [
          "asset",
          "area",
        ]),
      ),
    ).toEqual({
      name: "Press 4",
      values: { asset: "Press 4" },
      lockedFieldIds: ["asset"],
    });
  });

  it("forces locked values over what was sent, leaves the rest", () => {
    expect(
      applyPresetValues(
        fields,
        { asset: "Press 9", area: "Dock", count: "2" },
        preset({ asset: "Press 4", area: "Press shop" }, ["asset"]),
      ),
    ).toEqual({ asset: "Press 4", area: "Dock", count: "2" });
    expect(applyPresetValues(fields, { asset: "A" }, null)).toEqual({
      asset: "A",
    });
  });
});
