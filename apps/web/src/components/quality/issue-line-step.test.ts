import { describe, expect, it } from "vitest";
import { lineStep } from "./issue-line-step";

const line = {
  disposition: "pending" as const,
  itemId: "item",
  lotId: "lot",
  reworkDoneAt: null as string | null,
};

describe("lineStep", () => {
  it("offers the stock step that fits the decision", () => {
    expect(lineStep({ ...line, disposition: "scrap" }, false)).toBe("scrap");
    expect(
      lineStep({ ...line, disposition: "return_to_supplier" }, false),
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

  it("offers nothing undecided, released, closed or without material", () => {
    expect(lineStep(line, false)).toBeNull();
    expect(lineStep({ ...line, disposition: "use_as_is" }, false)).toBeNull();
    expect(lineStep({ ...line, disposition: "scrap" }, true)).toBeNull();
    expect(
      lineStep({ ...line, disposition: "scrap", itemId: null }, false),
    ).toBeNull();
    expect(
      lineStep({ ...line, disposition: "rework", lotId: null }, false),
    ).toBeNull();
  });
});
