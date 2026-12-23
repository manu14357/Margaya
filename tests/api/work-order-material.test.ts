import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {} }));

import type { StockItem } from "../../apps/api/src/inventory/catalog";
import {
  remaining,
  smaller,
  takeFromBins,
  unitsToReceive,
} from "../../apps/api/src/work-order-material/allocation";
import type { MaterialRow } from "../../apps/api/src/work-order-material/common";
import { overIssueProblem } from "../../apps/api/src/work-order-material/moves";
import { backflushLines } from "../../apps/api/src/work-order-material/output";

const row = (values: Partial<MaterialRow>) =>
  ({
    id: "m1",
    itemId: "i1",
    quantityPer: "2",
    scrapPercent: "0",
    requiredQuantity: "20",
    issuedQuantity: "0",
    consume: "backflush",
    ...values,
  }) as MaterialRow;
const item = {
  id: "i1",
  number: "STEEL",
  revision: "",
  unitCode: "kg",
  unitDecimals: 3,
  tracking: "quantity",
} as StockItem;

describe("splitting quantities", () => {
  it("never goes below zero", () => {
    expect(remaining("5", "2.5")).toBe("2.5");
    expect(remaining("2", "5")).toBe("0");
    expect(smaller("2.50", "3")).toBe("2.5");
  });

  it("takes from the first bins and uses them up", () => {
    const bins = [
      { binId: "a", onHand: "3" },
      { binId: "empty", onHand: "-1" },
      { binId: "b", onHand: "10" },
    ];
    expect(takeFromBins(bins, "5", null)).toEqual([
      { binId: "a", quantity: "3" },
      { binId: "b", quantity: "2" },
    ]);
    expect(takeFromBins(bins, "1", null)).toEqual([
      { binId: "b", quantity: "1" },
    ]);
  });

  it("asks the first bin for what is not there, so it is named", () => {
    expect(takeFromBins([{ binId: "a", onHand: "3" }], "5", "z")).toEqual([
      { binId: "a", quantity: "5" },
    ]);
    expect(takeFromBins([], "5", "z")).toEqual([{ binId: "z", quantity: "5" }]);
  });

  it("receives finished units first, and never one twice or a scrapped one", () => {
    const units = [
      { lotId: "1", status: "planned", received: false },
      { lotId: "2", status: "completed", received: true },
      { lotId: "3", status: "scrapped", received: false },
      { lotId: "4", status: "completed", received: false },
      { lotId: "5", status: "in_progress", received: false },
    ];
    expect(unitsToReceive(units, 2)).toEqual(["4", "5"]);
    expect(unitsToReceive(units, 9)).toEqual(["4", "5", "1"]);
  });
});

describe("over-issue", () => {
  const settings = { overIssueTolerancePct: "10", overIssueWithin: "warn" };
  const check = (issued: string, issuing: string, within = "warn") =>
    overIssueProblem(row({ issuedQuantity: issued }), item, issuing, {
      ...settings,
      overIssueWithin: within,
    } as never);

  it("says nothing up to what the order needs", () => {
    expect(check("15", "5")).toBeNull();
  });

  it("warns within the tolerance and blocks above it", () => {
    expect(check("15", "6")).toMatchObject({
      code: "over_issue",
      severity: "warn",
      values: { total: "21", required: "20", limit: "22" },
    });
    expect(check("15", "7.001")?.severity).toBe("block");
  });

  it("asks about material for pieces made again after scrap", () => {
    const again = (issuing: string, scrapped: string) =>
      overIssueProblem(
        row({ issuedQuantity: "20" }),
        item,
        issuing,
        { overIssueTolerancePct: "0", overIssueWithin: "silent" } as never,
        scrapped,
      )?.severity;
    // The row takes 2 a piece.
    expect(again("2", "0")).toBe("block");
    expect(again("2", "1")).toBe("warn");
    expect(again("2.1", "1")).toBe("block");
  });
});

describe("material taken with finished goods", () => {
  const items = new Map([["i1", item]]);

  it("takes what the received pieces used, loss included", () => {
    expect(backflushLines([row({ scrapPercent: "20" })], items, "4")).toEqual([
      { materialId: "m1", quantity: "10" },
    ]);
  });

  it("takes only the difference after an issue by hand", () => {
    expect(backflushLines([row({ issuedQuantity: "5" })], items, "4")).toEqual([
      { materialId: "m1", quantity: "3" },
    ]);
    expect(backflushLines([row({ issuedQuantity: "8" })], items, "4")).toEqual(
      [],
    );
  });

  it("leaves material alone that someone issues", () => {
    expect(backflushLines([row({ consume: "manual" })], items, "4")).toEqual(
      [],
    );
  });
});
