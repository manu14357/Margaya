import { describe, expect, it } from "vitest";
import {
  hiddenBodies,
  type ModelPart,
  modelPartsOf,
  type PartNode,
  partState,
  togglePart,
} from "./model-parts";

const leaf = (name: string, body: number, own = ""): PartNode => ({
  name,
  bodies: [{ name: own, body }],
  children: [],
});

// How a CAD kernel reports it: the bodies of an assembly sit together.
const assembly: PartNode = {
  name: "",
  bodies: [],
  children: [
    {
      name: "as1",
      bodies: [],
      children: [
        leaf("plate", 0, "solid"),
        {
          name: "rod-assembly",
          bodies: [
            { name: "nut", body: 1 },
            { name: "nut", body: 2 },
            { name: "rod", body: 3 },
          ],
          children: [],
        },
        { name: "empty", bodies: [], children: [] },
      ],
    },
  ],
};

const rows = (parts: ModelPart[]) =>
  parts.map((part) => [part.depth, part.name, part.group, part.bodies]);

describe("modelPartsOf", () => {
  it("gives every body a row, under the assemblies that hold several", () => {
    expect(rows(modelPartsOf(assembly))).toEqual([
      [0, "plate", false, [0]],
      [0, "rod-assembly", true, [1, 2, 3]],
      [1, "nut", false, [1]],
      [1, "nut", false, [2]],
      [1, "rod", false, [3]],
    ]);
  });

  it("names a lone body after the nodes around it", () => {
    const lone: PartNode = {
      name: "bracket",
      bodies: [],
      children: [leaf("", 0, "Solid1")],
    };
    expect(rows(modelPartsOf(lone))).toEqual([[0, "bracket", false, [0]]]);
    expect(rows(modelPartsOf(leaf("", 0, "Solid1")))).toEqual([
      [0, "Solid1", false, [0]],
    ]);
    expect(modelPartsOf({ name: "x", bodies: [], children: [] })).toEqual([]);
  });
});

describe("showing and hiding", () => {
  const parts = modelPartsOf(assembly);
  const row = (name: string) =>
    parts.find((part) => part.name === name) as ModelPart;

  it("switches an assembly's bodies together", () => {
    const hidden = togglePart(parts, new Set(), row("rod-assembly"));
    expect([...hiddenBodies(parts, hidden)]).toEqual([1, 2, 3]);
    expect(partState(parts, hidden, row("rod-assembly"))).toBe("hidden");
    expect(partState(parts, hidden, row("plate"))).toBe("shown");
    expect(togglePart(parts, hidden, row("rod-assembly")).size).toBe(0);
  });

  it("marks an assembly with some bodies off, and hides the rest next", () => {
    const some = togglePart(parts, new Set(), row("rod"));
    expect(partState(parts, some, row("rod-assembly"))).toBe("some");
    const all = togglePart(parts, some, row("rod-assembly"));
    expect([...hiddenBodies(parts, all)].sort()).toEqual([1, 2, 3]);
  });
});
