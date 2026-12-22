import { describe, expect, it } from "vitest";
import { compareParts } from "./model-compare";
import { modelPartsOf, partIdsOf, visibleParts } from "./model-parts";
import {
  distanceBetween,
  explodedOffsets,
  looksOf,
  MARK_COLOR,
  offsetsOf,
} from "./model-pose";

const leaf = (name: string, body: number) => ({
  name,
  bodies: [{ name, body }],
  children: [],
});

describe("part ids", () => {
  it("names parts by their place, and copies by their turn", () => {
    const tree = {
      name: "",
      bodies: [],
      children: [
        {
          name: "Wheel",
          bodies: [
            { name: "Bolt", body: 0 },
            { name: "Bolt", body: 1 },
          ],
          children: [],
        },
        { name: "", bodies: [{ name: "", body: 2 }], children: [] },
      ],
    };
    expect(partIdsOf(tree).chains).toEqual([
      ["Wheel/Bolt", "Wheel"],
      ["Wheel/Bolt#2", "Wheel"],
      ["part/part", "part"],
    ]);
    expect(modelPartsOf(tree).map((part) => part.partId)).toEqual([
      "Wheel",
      "Wheel/Bolt",
      "Wheel/Bolt#2",
      "part/part",
    ]);
  });

  it("keeps the ids the file carries", () => {
    const tree = {
      name: "",
      bodies: [],
      children: [
        {
          name: "Cart",
          partId: "cart",
          bodies: [
            { name: "Axle", body: 0, partId: "cart/axle" },
            { name: "Rim", body: 1, partId: "cart/rim" },
          ],
          children: [],
        },
      ],
    };
    expect(partIdsOf(tree).chains).toEqual([
      ["cart/axle", "cart"],
      ["cart/rim", "cart"],
    ]);
    expect(modelPartsOf(tree).map((part) => part.partId)).toEqual([
      "cart/axle",
      "cart/rim",
    ]);
  });

  it("folds assemblies away and finds parts in them", () => {
    const parts = modelPartsOf({
      name: "",
      bodies: [],
      children: [
        {
          name: "Wheel",
          bodies: [],
          children: [leaf("Rim", 0), leaf("Hex bolt", 1)],
        },
        leaf("Frame", 2),
      ],
    });
    const names = (search: string, folded: string[] = []) =>
      visibleParts(parts, search, new Set(folded)).map((part) => part.name);
    const wheel = parts.find((part) => part.group)?.id ?? "";
    expect(names("")).toEqual(["Wheel", "Rim", "Hex bolt", "Frame"]);
    expect(names("", [wheel])).toEqual(["Wheel", "Frame"]);
    expect(names("BOLT hex", [wheel])).toEqual(["Wheel", "Hex bolt"]);
    expect(names("nothing")).toEqual([]);
  });
});

describe("poses", () => {
  const chains = [
    ["a/1", "a", "m"],
    ["a/2", "a", "m"],
    ["b", "m"],
  ];

  it("lets the closest name decide", () => {
    const looks = looksOf(chains, {
      hidden: ["a"],
      shown: ["a/1", "b"],
      ghosted: [],
      marked: ["b"],
      colors: { a: "#112233" },
    });
    expect(looks).toEqual([
      { hidden: false, ghosted: false, color: "#112233" },
      { hidden: true, ghosted: false, color: "#112233" },
      { hidden: false, ghosted: false, color: MARK_COLOR },
    ]);
  });

  it("hides the unnamed only when it says what is shown", () => {
    expect(looksOf(chains, { ghosted: ["b"] }).map((l) => l.hidden)).toEqual([
      false,
      false,
      false,
    ]);
    expect(
      looksOf(chains, { shown: ["a"], ghosted: ["b"] }).map((l) => [
        l.hidden,
        l.ghosted,
      ]),
    ).toEqual([
      [false, false],
      [false, false],
      [false, true],
    ]);
    expect(looksOf(chains, { shown: [] }).every((l) => l.hidden)).toBe(true);
  });

  it("adds a part's move to its assembly's", () => {
    expect(
      offsetsOf(chains, { a: [10, 0, 0], "a/2": [0, 5, 0], gone: [1, 1, 1] }),
    ).toEqual([
      [10, 0, 0],
      [10, 5, 0],
      [0, 0, 0],
    ]);
  });

  it("explodes away from the middle and measures along the axes", () => {
    expect(
      explodedOffsets(
        [
          [10, 0, 0],
          [0, -4, 0],
        ],
        [0, 0, 0],
        0.5,
      ),
    ).toEqual([
      [5, 0, 0],
      [0, -2, 0],
    ]);
    expect(distanceBetween([1, 1, 1], [4, -3, 1])).toEqual({
      distance: 5,
      along: [3, 4, 0],
    });
  });
});

describe("comparing two revisions", () => {
  const at = (x: number, turn = 1) => [
    turn,
    0,
    0,
    0,
    0,
    turn,
    0,
    0,
    0,
    0,
    1,
    0,
    x,
    0,
    0,
    1,
  ];
  const part = (id: string, name: string, shape: string | null, x = 0) => ({
    id,
    name,
    shape,
    transform: at(x),
  });

  it("finds added, removed, changed, moved and turned parts", () => {
    const before = [
      part("frame", "Frame", "s1"),
      part("cover", "Cover", "s2"),
      part("pump", "Pump", "s3", 100),
      part("lever", "Lever", "s4"),
      part("seal", "Seal", "s5"),
    ];
    const after = [
      part("frame", "Frame", "s1"),
      part("cover", "Cover", "s2b"),
      part("pump", "Pump", "s3", 112.5),
      { ...part("lever", "Lever", "s4"), transform: at(0, -1) },
      part("sensor", "Sensor", "s6"),
    ];
    const { changes, same } = compareParts(before, after);
    expect(same).toBe(1);
    expect(
      changes.map((c) => [c.kind, c.name, c.before, c.after, c.distance]),
    ).toEqual([
      ["added", "Sensor", null, "sensor", null],
      ["removed", "Seal", "seal", null, null],
      ["changed", "Cover", "cover", "cover", null],
      ["moved", "Lever", "lever", "lever", null],
      ["moved", "Pump", "pump", "pump", 12.5],
    ]);
  });

  it("pairs renumbered copies by shape, those in place first", () => {
    const before = [
      part("b:1", "Bolt:1", "b", 0),
      part("b:2", "Bolt:2", "b", 10),
    ];
    const after = [
      part("b:3", "Bolt:3", "b", 30),
      part("b:4", "Bolt:4", "b", 10),
    ];
    const { changes, same } = compareParts(before, after);
    expect(same).toBe(1);
    expect(changes).toEqual([
      {
        kind: "moved",
        name: "Bolt:3",
        before: "b:1",
        after: "b:3",
        distance: 30,
      },
    ]);
  });

  it("ignores the rounding of two exports", () => {
    expect(
      compareParts([part("a", "A", "s", 1)], [part("a", "A", "s", 1.0004)]),
    ).toEqual({ changes: [], same: 1 });
    expect(
      compareParts([part("a", "A", null)], [part("a", "A", "s")]).same,
    ).toBe(1);
  });
});
