import { describe, expect, it, vi } from "vitest";
import { readCallouts } from "../../../apps/api/src/drawing/read-ai";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));

const callout = (over: object = {}) => ({
  text: "25 ±0.1",
  kind: "dimension",
  x: 0.1,
  y: 0.1,
  width: 0.05,
  height: 0.02,
  confidence: 0.9,
  ...over,
});

describe("the callouts of an answer", () => {
  it("keeps the rest when one is written wrong", () => {
    const found = readCallouts({
      callouts: [callout(), callout({ x: 1.02 }), callout({ text: "R3" })],
    });
    expect(found?.map(({ text }) => text)).toEqual(["25 ±0.1", "R3"]);
  });

  it("takes a sheet with more than 150", () => {
    const callouts = Array.from({ length: 200 }, () => callout());
    expect(readCallouts({ callouts })).toHaveLength(200);
  });

  it("tells an empty sheet from an answer that can't be used", () => {
    expect(readCallouts({ callouts: [] })).toEqual([]);
    expect(readCallouts({ callouts: [{ text: 5 }] })).toBeNull();
    expect(readCallouts("no")).toBeNull();
  });
});
