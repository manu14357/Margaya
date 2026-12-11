import { describe, expect, it, vi } from "vitest";

vi.mock("../../apps/api/src/database", () => ({ default: {} }));

import {
  hideStock,
  withoutStock,
} from "../../apps/api/src/inventory/hidden-stock";
import {
  assertPreflight,
  type PostingProblem,
} from "../../apps/api/src/utils/posting";

const problem = (
  code: string,
  values: PostingProblem["values"],
): PostingProblem => ({
  code,
  severity: "block",
  message: "STEEL: 13 on hand",
  values: { item: "STEEL", unit: "kg", ...values },
  target: { type: "stock", id: code },
});
const short = problem("negative_stock", {
  lot: "L-1",
  bin: "A1",
  onHand: "13",
  needed: "19",
});

describe("problems without the stock they speak of", () => {
  it("hides the number in the values and the message", () => {
    expect(
      hideStock([
        short,
        problem("inspection_hold", { bin: "HOLD", held: "13" }),
        problem("material_short", {
          needed: "20",
          free: "13",
          available: "14",
        }),
      ]).map(({ message, values }) => [message, values]),
    ).toEqual([
      [
        "STEEL, lot L-1 in A1: not enough stock there.",
        expect.objectContaining({ onHand: null, needed: "19" }),
      ],
      [
        "STEEL in HOLD: some of it waits for inspection.",
        expect.objectContaining({ held: null }),
      ],
      [
        "STEEL: 20 kg needed, not enough is free at this site.",
        expect.objectContaining({ needed: "20", free: null, available: null }),
      ],
    ]);
  });

  it("hides what was asked of a place the server chose", () => {
    expect(hideStock([short], { split: true })[0]?.values).toMatchObject({
      onHand: null,
      needed: null,
    });
  });

  it("leaves other problems and errors alone", async () => {
    const other = problem("over_issue", { total: "24" });
    expect(hideStock([other])).toEqual([other]);
    const refusal = (problems: PostingProblem[]) => {
      try {
        assertPreflight(problems);
      } catch (error) {
        return error;
      }
    };
    expect(await withoutStock(refusal([other]))).toBeNull();
    expect(await withoutStock(new Error("13"))).toBeNull();
    const hidden = await withoutStock(refusal([other, short]));
    expect(hidden?.status).toBe(422);
    expect(hidden?.message).not.toContain("L-1 in A1: 13");
    expect(await hidden?.res?.json()).toMatchObject({
      code: "PREFLIGHT_BLOCKED",
      problems: [{ code: "negative_stock" }, { code: "over_issue" }],
    });
  });
});
