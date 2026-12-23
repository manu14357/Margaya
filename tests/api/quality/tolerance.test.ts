import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import {
  normalizeSections,
  sectionsDiffer,
} from "../../../apps/api/src/inspection/definition";
import {
  itemState,
  toleranceLimits,
  withinLimits,
} from "../../../apps/api/src/inspection/scoring";

type ItemInput = Parameters<
  typeof normalizeSections
>[0][number]["items"][number];

const numberItem = (extra: Partial<ItemInput>): ItemInput =>
  ({ id: "bore", kind: "number", label: "Bore", ...extra }) as ItemInput;

const sections = (item: ItemInput) =>
  normalizeSections([{ id: "s", title: "", items: [item] }]);

function status(run: () => unknown): number | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof HTTPException) return error.status;
    throw error;
  }
}

describe("nominal and tolerance limits", () => {
  it("gives nominal minus and plus the tolerances, without float noise", () => {
    expect(toleranceLimits(0.8, 0.1, 0.1)).toEqual({ min: 0.7, max: 0.9 });
    expect(toleranceLimits(25, 0.05, 0.02)).toEqual({ min: 24.98, max: 25.05 });
    // A one-sided tolerance keeps the other limit at the nominal.
    expect(toleranceLimits(10, 0.5, 0)).toEqual({ min: 10, max: 10.5 });
    // Signs are ignored: a minus tolerance written as negative still widens.
    expect(toleranceLimits(10, 0.5, -0.25)).toEqual({ min: 9.75, max: 10.5 });
  });

  it("stores the derived limits on the item and grades against them", () => {
    const [section] = sections(
      numberItem({ nominal: 25, tolPlus: 0.05, tolMinus: 0.02, unit: "mm" }),
    );
    const item = section?.items[0];
    expect(item).toMatchObject({
      nominal: 25,
      tolPlus: 0.05,
      tolMinus: 0.02,
      min: 24.98,
      max: 25.05,
      unit: "mm",
    });
    if (!item) throw new Error("no item");
    expect(withinLimits(item, 25.05)).toBe(true);
    expect(withinLimits(item, 25.051)).toBe(false);
    expect(withinLimits(item, 24.98)).toBe(true);
    expect(itemState(item, { numberValue: 24.97 })).toBe("fail");
  });

  it("refuses tolerances without a nominal, a mix with limits, or a bare nominal", () => {
    expect(status(() => sections(numberItem({ tolPlus: 0.1 })))).toBe(400);
    expect(
      status(() => sections(numberItem({ nominal: 5, tolPlus: 0.1, min: 4 }))),
    ).toBe(400);
    expect(status(() => sections(numberItem({ nominal: 5 })))).toBe(400);
  });

  it("leaves items without a nominal as they were, so no new version starts", () => {
    const first = sections(numberItem({ min: 1, max: 2 }));
    const item = first[0]?.items[0];
    expect(item && "nominal" in item).toBe(false);
    const again = sections(numberItem({ min: 1, max: 2 }));
    expect(sectionsDiffer(again, first)).toBe(false);
  });

  it("drops tolerance fields from items that are not numbers", () => {
    const [section] = sections({
      id: "ok",
      kind: "pass_fail",
      label: "Looks right",
    } as ItemInput);
    expect(section?.items[0] && "nominal" in section.items[0]).toBe(false);
  });
});
