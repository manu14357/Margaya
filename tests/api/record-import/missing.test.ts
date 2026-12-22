import { describe, expect, it } from "vitest";
import { missingLookups } from "../../../apps/api/src/record-import/missing";

describe("missing lookups", () => {
  it("lists each missing name once, counting rows, and refuses the rows unless asked", () => {
    const missing = missingLookups({
      createMissing: false,
      allowed: { customer: true },
    });
    expect(missing.note("customer", "Fresh  Fields", "customer")).toMatchObject(
      {
        column: "customer",
        code: "not_found",
        values: { value: "Fresh  Fields" },
      },
    );
    missing.note("customer", "fresh fields", "customer");
    expect(missing.list()).toEqual([
      { kind: "customer", value: "Fresh  Fields", rows: 2, allowed: true },
    ]);
    expect(missing.toCreate("customer")).toEqual([]);
  });

  it("makes only the kinds the person may create", () => {
    const missing = missingLookups({
      createMissing: true,
      allowed: { unit: true, category: false },
    });
    expect(missing.note("unit", "ROLL", "unit")).toBeNull();
    expect(missing.note("category", "Packing", "category")?.code).toBe(
      "not_found",
    );
    expect(missing.toCreate("unit")).toEqual(["ROLL"]);
    expect(missing.toCreate("category")).toEqual([]);
    expect(missing.key("unit", " roll ")).toBe(missing.key("unit", "ROLL"));
  });
});
