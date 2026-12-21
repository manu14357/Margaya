import { describe, expect, it } from "vitest";
import {
  allocateLots,
  returnableQuantity,
} from "../../../apps/api/src/supplier-return/service";

const lots = [
  { lotId: "a", quantity: "6" },
  { lotId: "b", quantity: "4.5" },
];

describe("what goes back to a supplier", () => {
  it("is what was received less what other returns took", () => {
    expect(returnableQuantity("10", "4")).toBe("6");
    expect(returnableQuantity("10", "10")).toBe("0");
    // A receipt corrected down after a return shipped.
    expect(returnableQuantity("3", "4")).toBe("0");
  });

  it("takes the receipt's lots in order", () => {
    expect(allocateLots(lots, "6")).toEqual([{ lotId: "a", quantity: "6" }]);
    expect(allocateLots(lots, "7.5")).toEqual([
      { lotId: "a", quantity: "6" },
      { lotId: "b", quantity: "1.5" },
    ]);
  });

  it("skips what other returns took of each lot", () => {
    const taken = [
      { lotId: "a", quantity: "2" },
      { lotId: "a", quantity: "3" },
      { lotId: "b", quantity: "4.5" },
    ];
    expect(allocateLots(lots, "1", taken)).toEqual([
      { lotId: "a", quantity: "1" },
    ]);
    expect(allocateLots(lots, "3", taken)).toEqual([
      { lotId: "a", quantity: "1" },
    ]);
  });
});
