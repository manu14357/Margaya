import { describe, expect, it } from "vitest";
import { lineStep } from "./issue-line-step";

type Step = {
  kind: "scrap" | "customer_return" | "supplier_return";
  state: "done" | "waiting" | "open" | "nothing_left";
  document: {
    id: string;
    number: string;
    type: "stock_document" | "supplier_return";
    status: string;
  } | null;
};

const line = {
  disposition: "pending" as const,
  itemId: "item",
  lotId: "lot",
  reworkDoneAt: null as string | null,
  carryOut: null as Step | null,
};
const open = (kind: Step["kind"]): Step => ({
  kind,
  state: "open",
  document: null,
});

describe("lineStep", () => {
  it("offers the stock step that fits the decision", () => {
    expect(
      lineStep(
        { ...line, disposition: "scrap", carryOut: open("scrap") },
        false,
      ),
    ).toBe("scrap");
    expect(
      lineStep(
        {
          ...line,
          disposition: "return_to_customer",
          carryOut: open("customer_return"),
        },
        false,
      ),
    ).toBe("customer");
    expect(
      lineStep(
        {
          ...line,
          disposition: "return_to_supplier",
          carryOut: open("supplier_return"),
        },
        false,
      ),
    ).toBe("return");
    expect(lineStep({ ...line, disposition: "rework" }, false)).toBe(
      "rework_done",
    );
    expect(
      lineStep(
        { ...line, disposition: "repair", reworkDoneAt: "2026-12-22" },
        false,
      ),
    ).toBe("rework_reopen");
  });

  it("shows a posted or waiting step, also once closed", () => {
    const carried: Step = {
      kind: "scrap",
      state: "done",
      document: {
        id: "doc",
        number: "ADJ-1",
        type: "stock_document",
        status: "posted",
      },
    };
    expect(
      lineStep({ ...line, disposition: "scrap", carryOut: carried }, true),
    ).toBe("carried");
    expect(
      lineStep(
        {
          ...line,
          disposition: "scrap",
          carryOut: { ...carried, state: "waiting" },
        },
        false,
      ),
    ).toBe("carried");
    expect(
      lineStep(
        {
          ...line,
          disposition: "scrap",
          carryOut: { ...carried, state: "nothing_left", document: null },
        },
        false,
      ),
    ).toBe("nothing_left");
  });

  it("offers nothing undecided, released, closed or without a step", () => {
    expect(lineStep(line, false)).toBeNull();
    expect(lineStep({ ...line, disposition: "use_as_is" }, false)).toBeNull();
    expect(
      lineStep(
        { ...line, disposition: "scrap", carryOut: open("scrap") },
        true,
      ),
    ).toBeNull();
    // No item, or Inventory off: the decision is only recorded.
    expect(lineStep({ ...line, disposition: "scrap" }, false)).toBeNull();
    expect(
      lineStep({ ...line, disposition: "rework", lotId: null }, false),
    ).toBeNull();
  });
});
