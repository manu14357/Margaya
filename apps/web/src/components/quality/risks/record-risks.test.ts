import { describe, expect, it } from "vitest";
import { riskFilterOf } from "./record-risks";

describe("riskFilterOf", () => {
  it("lists a record's open risks and names it on a new one", () => {
    expect(riskFilterOf({ type: "item", id: "i1" })).toEqual({
      query: { status: "active", itemId: "i1" },
      target: { targetType: "item", itemId: "i1" },
    });
    expect(riskFilterOf({ type: "supplier", id: "s1" })).toEqual({
      query: { status: "active", supplierId: "s1" },
      target: { targetType: "supplier", supplierId: "s1" },
    });
    expect(riskFilterOf({ type: "work_center", id: "w1" })).toEqual({
      query: { status: "active", workCenterId: "w1" },
      target: { targetType: "work_center", workCenterId: "w1" },
    });
  });
});
