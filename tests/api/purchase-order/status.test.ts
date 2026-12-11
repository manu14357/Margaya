import { describe, expect, it } from "vitest";
import {
  allowedOrderActions,
  isLineComplete,
  outstandingQuantity,
  overReceiptProblem,
  receivingStatus,
  stateAllows,
  toPurchaseQuantity,
} from "../../../apps/api/src/purchase-order/status";

const line = (
  quantity: string,
  receivedQuantity = "0",
  shortClosedAt: Date | null = null,
) => ({ quantity, receivedQuantity, shortClosedAt });
const order = (
  status: Parameters<typeof stateAllows>[1]["status"],
  over: Partial<Parameters<typeof stateAllows>[1]> = {},
) => ({ status, amending: false, revision: 1, ...over });

describe("the status the lines give", () => {
  it("follows what arrived", () => {
    expect(receivingStatus([line("5"), line("2")])).toBe("released");
    expect(receivingStatus([line("5", "5"), line("2")])).toBe(
      "partially_received",
    );
    expect(receivingStatus([line("5", "5.0"), line("2", "3")])).toBe(
      "received",
    );
  });

  it("counts a line closed short as done, and goes back on a void", () => {
    const short = line("5", "0", new Date());
    expect(receivingStatus([short, line("2", "2")])).toBe("received");
    expect(receivingStatus([short, line("2")])).toBe("released");
    expect(isLineComplete(short)).toBe(true);
    expect(outstandingQuantity(short)).toBe("0");
  });

  it("never shows less than nothing to come", () => {
    expect(outstandingQuantity(line("5", "1.5"))).toBe("3.5");
    expect(outstandingQuantity(line("5", "6"))).toBe("0");
  });
});

describe("receiving more than ordered", () => {
  const check = (receiving: string, over = {}) =>
    overReceiptProblem({
      lineId: "l1",
      label: "Bolt",
      unit: "BOX",
      ordered: "10",
      alreadyReceived: "8",
      receiving,
      tolerancePct: "10",
      withinTolerance: "warn",
      ...over,
    });

  it("passes up to the order, warns inside the tolerance, blocks above", () => {
    expect(check("2")).toBeNull();
    expect(check("3")).toMatchObject({ severity: "warn" });
    expect(check("3.000001")).toMatchObject({
      severity: "block",
      values: { allowed: "11" },
    });
  });

  it("says nothing inside the tolerance when the setting is silent", () => {
    expect(check("3", { withinTolerance: "silent" })).toBeNull();
    expect(check("4", { withinTolerance: "silent" })).toMatchObject({
      severity: "block",
    });
  });

  it("allows nothing over without a tolerance", () => {
    expect(check("2.000001", { tolerancePct: "0" })).toMatchObject({
      severity: "block",
    });
  });
});

describe("back to the purchase unit", () => {
  it("finds the number that converts exactly", () => {
    expect(toPurchaseQuantity("12", "12")).toBe("1");
    expect(toPurchaseQuantity("6", "12")).toBe("0.5");
    // A factor with six places still gives a whole one.
    expect(toPurchaseQuantity("0.333333", "0.333333")).toBe("1");
  });
});

describe("what an order allows", () => {
  it("lets only a draft be edited, until a change is started", () => {
    expect(stateAllows("edit", order("draft"), [])).toBe(true);
    expect(stateAllows("edit", order("released"), [line("1")])).toBe(false);
    expect(
      stateAllows("edit", order("released", { amending: true }), [line("1")]),
    ).toBe(true);
    expect(stateAllows("edit", order("closed"), [line("1")])).toBe(false);
  });

  it("holds receiving and sending while a change is open", () => {
    const changing = order("released", { amending: true });
    for (const action of ["receive", "send", "close", "confirm"] as const) {
      expect(stateAllows(action, changing, [line("1")]), action).toBe(false);
      expect(stateAllows(action, order("released"), [line("1")])).toBe(true);
    }
  });

  it("cancels only while nothing arrived, and deletes only a first draft", () => {
    expect(stateAllows("cancel", order("released"), [line("1")])).toBe(true);
    expect(stateAllows("cancel", order("released"), [line("2", "1")])).toBe(
      false,
    );
    expect(stateAllows("delete", order("draft", { revision: 0 }), [])).toBe(
      true,
    );
    expect(stateAllows("delete", order("draft"), [])).toBe(false);
  });

  it("offers only what the person may do", () => {
    const receiver = allowedOrderActions(
      order("released"),
      [line("1")],
      (permission) => permission.purchase_order?.[0] === "receive",
    );
    expect(receiver).toEqual(["receive"]);
  });
});
