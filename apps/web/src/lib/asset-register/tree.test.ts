import { describe, expect, it } from "vitest";
import {
  buildAssetTree,
  descendantIds,
  flattenAssetTree,
  locationPaths,
  type TreeItem,
} from "./tree";

const items: TreeItem[] = [
  {
    id: "press",
    kind: "asset",
    name: "Press 4",
    code: "PR-04",
    parentId: "line",
  },
  {
    id: "line",
    kind: "location",
    name: "Line 2",
    code: "L2",
    parentId: "plant",
  },
  {
    id: "plant",
    kind: "location",
    name: "Plant 1",
    code: "P1",
    parentId: null,
  },
  { id: "dock", kind: "location", name: "Dock", code: "DK", parentId: "plant" },
  { id: "truck", kind: "asset", name: "Forklift", code: "FL", parentId: null },
  { id: "orphan", kind: "asset", name: "Orphan", code: "OR", parentId: "gone" },
];

describe("asset tree", () => {
  it("nests locations, sorts locations first and lifts orphans to the top", () => {
    const rows = flattenAssetTree(buildAssetTree(items), new Set());
    expect(rows.map((row) => [row.item.id, row.depth])).toEqual([
      ["plant", 0],
      ["dock", 1],
      ["line", 1],
      ["press", 2],
      ["truck", 0],
      ["orphan", 0],
    ]);
  });

  it("hides what a collapsed location holds", () => {
    const rows = flattenAssetTree(buildAssetTree(items), new Set(["plant"]));
    expect(rows.map((row) => row.item.id)).toEqual([
      "plant",
      "truck",
      "orphan",
    ]);
  });

  it("survives a loop in stale data", () => {
    const loop: TreeItem[] = [
      { id: "a", kind: "location", name: "A", code: "A", parentId: "b" },
      { id: "b", kind: "location", name: "B", code: "B", parentId: "a" },
    ];
    expect(flattenAssetTree(buildAssetTree(loop), new Set())).toHaveLength(0);
  });

  it("names locations with their path and finds descendants", () => {
    const paths = locationPaths(items);
    expect(paths.get("line")).toBe("Plant 1 › Line 2");
    expect(paths.has("press")).toBe(false);
    expect([...descendantIds(items, "plant")].sort()).toEqual([
      "dock",
      "line",
      "plant",
      "press",
    ]);
  });
});
