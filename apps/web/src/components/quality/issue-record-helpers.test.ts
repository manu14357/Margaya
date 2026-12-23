import { describe, expect, it } from "vitest";
import { lineItemsOf } from "./issue-change-requests";
import { splitParts } from "./issue-lines-section";
import { recordHits } from "./issue-record-picker";

describe("NCR record helpers", () => {
  it("splits a line only strictly inside its quantity", () => {
    expect(splitParts("2.5", 10)).toEqual({ part: 2.5, rest: 7.5 });
    expect(splitParts("0.1", 0.3)).toEqual({ part: 0.1, rest: 0.2 });
    expect(splitParts("10", 10)).toBeNull();
    expect(splitParts("12", 10)).toBeNull();
    expect(splitParts("0", 10)).toBeNull();
    expect(splitParts("", 10)).toBeNull();
    expect(splitParts("abc", 10)).toBeNull();
    expect(splitParts("3", null)).toBeNull();
  });

  it("offers each item on the NCR's lines once, in line order", () => {
    expect(
      lineItemsOf([
        { itemId: "b", description: "Bracket" },
        { itemId: null, description: "Loose screws" },
        { itemId: "a", description: "Axle" },
        { itemId: "b", description: "Bracket again" },
      ]),
    ).toEqual([
      { id: "b", description: "Bracket" },
      { id: "a", description: "Axle" },
    ]);
  });

  it("keeps only search results of the chosen kind", () => {
    expect(
      recordHits(
        [
          { id: "1", title: "WO-1", recordType: "work_order" },
          { id: "2", title: "PO-1", recordType: "purchase_order" },
          { id: "3", title: "A task" },
          { id: "4", title: "WO-2", recordType: "work_order" },
        ],
        "work_order",
      ),
    ).toEqual([
      { id: "1", title: "WO-1" },
      { id: "4", title: "WO-2" },
    ]);
  });
});
