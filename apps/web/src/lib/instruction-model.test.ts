import type { PosedPart, ShownPart } from "@margaya/file-preview";
import { describe, expect, it } from "vitest";
import {
  coverage,
  lineOfPart,
  partName,
  partsUnder,
  stepPose,
  suggestMoves,
} from "./instruction-model";

const part = (
  id: string,
  centre: [number, number, number],
  size: [number, number, number],
): ShownPart => ({
  id,
  name: id,
  shape: null,
  transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...centre, 1],
  size,
});

const tree: PosedPart[] = [
  { id: "asm", name: "Assembly", group: true, depth: 0 },
  { id: "plate", name: "1001_Plate:1", group: false, depth: 1 },
  { id: "sub", name: "Hinge", group: true, depth: 1 },
  { id: "pin", name: "Pin<1>", group: false, depth: 2 },
  { id: "leaf", name: "Leaf", group: false, depth: 2 },
  { id: "bolt", name: "Bolt M6", group: false, depth: 1 },
];

describe("stepPose", () => {
  const view = {
    shown: ["pin"],
    ghosted: ["plate"],
    hidden: ["bolt"],
    camera: { position: [1, 2, 3], target: [0, 0, 0] },
    move: { partIds: ["pin"], direction: [0, 0, 1], distanceMm: 30 },
  };

  it("holds the moving parts away at the start and in place at the end", () => {
    expect(stepPose(view, "start")).toMatchObject({
      marked: ["pin", "pin"],
      ghosted: ["plate"],
      hidden: ["bolt"],
      offsets: { pin: [0, 0, 30] },
      camera: { position: [1, 2, 3], target: [0, 0, 0] },
    });
    expect(stepPose(view, "end").offsets).toEqual({});
  });

  it("keeps the reader's own view without a saved camera", () => {
    expect(stepPose({ ...view, camera: null, move: null }).camera).toBeNull();
  });
});

describe("partsUnder", () => {
  it("opens assemblies to their single parts", () => {
    expect([...partsUnder(tree, ["sub", "bolt"])].sort()).toEqual([
      "bolt",
      "leaf",
      "pin",
    ]);
    expect([...partsUnder(tree, ["asm"])]).toHaveLength(4);
  });
});

describe("suggestMoves", () => {
  // A pin standing in a plate, under a cover that reaches over it.
  const plate = part("plate", [0, 0, 5], [100, 100, 10]);
  const pin = part("pin", [0, 0, 15], [10, 10, 30]);
  const cover = part("cover", [0, 0, 45], [40, 40, 10]);

  it("goes up when nothing is above", () => {
    const [best] = suggestMoves(
      [plate, pin],
      new Set(["pin"]),
      new Set(["plate"]),
    );
    expect(best).toMatchObject({ direction: [0, 0, 1], free: true });
    expect(best?.distanceMm).toBeGreaterThan(30);
  });

  it("goes round what reaches past the part", () => {
    const ranked = suggestMoves(
      [plate, pin, cover],
      new Set(["pin"]),
      new Set(["plate", "cover"]),
    );
    expect(ranked[0]?.direction).not.toEqual([0, 0, 1]);
    expect(ranked.find((one) => one.direction[2] === 1)).toMatchObject({
      free: false,
      blockers: ["cover"],
    });
  });

  it("ignores parts that are not in place yet", () => {
    const [best] = suggestMoves(
      [plate, pin, cover],
      new Set(["pin"]),
      new Set(["plate"]),
    );
    expect(best?.direction).toEqual([0, 0, 1]);
  });

  it("proposes nothing without moving parts", () => {
    expect(suggestMoves([plate], new Set(["pin"]), new Set())).toEqual([]);
  });
});

describe("coverage", () => {
  const lines = [
    { lineId: "l1", itemId: "i1", number: "1001", name: "Plate" },
    { lineId: "l2", itemId: "i2", number: "2002", name: "Pin" },
    { lineId: "l3", itemId: "i3", number: "3003", name: "Washer" },
  ];

  it("names parts and BOM lines no step is about", () => {
    const report = coverage(
      tree,
      [
        { id: "s1", number: 1, view: { shown: ["plate"], move: null } },
        { id: "s2", number: 2, view: null },
        {
          id: "s3",
          number: 3,
          view: {
            shown: [],
            move: { partIds: ["pin"], direction: [0, 0, 1], distanceMm: 1 },
          },
        },
      ],
      lines,
    );
    expect(report.parts.map((one) => one.name)).toEqual(["Leaf", "Bolt M6"]);
    expect(report.lines.map((line) => line.lineId)).toEqual(["l3"]);
    expect(report.lineSteps.get("l1")).toEqual([1]);
    expect(report.lineSteps.get("l2")).toEqual([3]);
  });

  it("matches parts to lines by number first, then by name", () => {
    expect(lineOfPart("1001_Plate:1", lines)?.lineId).toBe("l1");
    expect(lineOfPart("Pin<1>", lines)?.lineId).toBe("l2");
    expect(lineOfPart("Cover", lines)).toBeNull();
    expect(partName("washer.step")).toBe("washer");
  });
});
