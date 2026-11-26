import { describe, expect, it } from "vitest";
import { createElement } from "../src/create.js";
import type { MindMapElement, MindMapNode } from "../src/elements.js";
import { hitTest } from "../src/geometry.js";
import {
  addMindMapChild,
  addMindMapSibling,
  applyMindMapDrop,
  createMindMap,
  fitMindMap,
  layoutMindMap,
  looksLikeOutline,
  MINDMAP_LIMITS,
  mindMapDepths,
  mindMapDropTarget,
  mindMapGeometry,
  mindMapHitAt,
  mindMapNeighbour,
  mindMapRootPoint,
  mindMapTogglePoint,
  mindMapToMarkdown,
  moveMindMapNode,
  normalizeMindMapNodes,
  outlineToMindMapNodes,
  outlineUnderNode,
  parseOutline,
  removeMindMapNode,
  rootSides,
  setMindMapCollapsed,
  sizeMindMapNodes,
} from "../src/mindmap.js";
import { buildElementDrawing } from "../src/render/shapes.js";
import { renderToSvg } from "../src/render/svg.js";
import { estimateTextWidth } from "../src/render/text.js";
import { extractBoardText } from "../src/text.js";
import { parseElement } from "../src/validate.js";

const node = (
  id: string,
  parentId: string | null,
  text = id,
  extra: Partial<MindMapNode> = {},
): MindMapNode => ({
  id,
  parentId,
  text,
  collapsed: false,
  width: 80,
  height: 30,
  ...extra,
});

/** root -> a (a1, a2), b, c */
const sample = (): MindMapNode[] => [
  node("root", null, "Root", { width: 120, height: 50 }),
  node("a", "root"),
  node("a1", "a"),
  node("a2", "a"),
  node("b", "root"),
  node("c", "root"),
];

const mapOf = (
  nodes: MindMapNode[],
  extra: Partial<MindMapElement> = {},
): MindMapElement => ({
  ...createElement("mindmap", { id: "map", nodes }),
  x: 100,
  y: 200,
  ...extra,
});

describe("mind map tree editing", () => {
  it("adds a child last and opens a collapsed parent", () => {
    const nodes = setMindMapCollapsed(sample(), "a", true);
    const { nodes: next, id } = addMindMapChild(nodes, "a", { text: "a3" });
    const kids = next.filter((entry) => entry.parentId === "a");
    expect(kids.map((entry) => entry.text)).toEqual(["a1", "a2", "a3"]);
    expect(next.find((entry) => entry.id === "a")?.collapsed).toBe(false);
    expect(next.find((entry) => entry.id === id)?.parentId).toBe("a");
  });

  it("adds a sibling right after the node, and a child for the root", () => {
    const { nodes } = addMindMapSibling(sample(), "a1", { text: "new" });
    expect(
      nodes
        .filter((entry) => entry.parentId === "a")
        .map((entry) => entry.text),
    ).toEqual(["a1", "new", "a2"]);
    const fromRoot = addMindMapSibling(sample(), "root", { text: "x" });
    expect(
      fromRoot.nodes.find((entry) => entry.id === fromRoot.id)?.parentId,
    ).toBe("root");
  });

  it("removes a branch and picks the next node to select", () => {
    const { nodes, focusId } = removeMindMapNode(sample(), "a");
    expect(nodes.map((entry) => entry.id)).toEqual(["root", "b", "c"]);
    expect(focusId).toBe("b");
    expect(removeMindMapNode(sample(), "c").focusId).toBe("b");
    expect(removeMindMapNode(sample(), "a1").focusId).toBe("a2");
    expect(removeMindMapNode(sample(), "a2").focusId).toBe("a1");
    // The root stays: deleting it means deleting the element.
    expect(removeMindMapNode(sample(), "root").nodes).toHaveLength(6);
  });

  it("moves a branch to a new parent and position, never into itself", () => {
    const moved = moveMindMapNode(sample(), "a", "c", 0);
    expect(moved?.find((entry) => entry.id === "a")?.parentId).toBe("c");
    expect(moved?.find((entry) => entry.id === "a1")?.parentId).toBe("a");
    expect(moveMindMapNode(sample(), "a", "a1", 0)).toBeNull();
    expect(moveMindMapNode(sample(), "root", "a", 0)).toBeNull();
    const reordered = moveMindMapNode(sample(), "c", "root", 0);
    expect(
      reordered
        ?.filter((entry) => entry.parentId === "root")
        .map((entry) => entry.id),
    ).toEqual(["c", "a", "b"]);
  });

  it("repairs broken trees: one root first, no loops, no orphans", () => {
    const repaired = normalizeMindMapNodes([
      node("x", "y"),
      node("y", "x"),
      node("r", null),
      node("dup", "r"),
      node("dup", "x"),
      node("orphan", "missing"),
      node("second", null),
    ]);
    expect(repaired[0]?.id).toBe("r");
    expect(repaired[0]?.parentId).toBeNull();
    expect(repaired.filter((entry) => entry.id === "dup")).toHaveLength(1);
    const depths = mindMapDepths(repaired);
    for (const entry of repaired) expect(depths.has(entry.id)).toBe(true);
    expect(repaired.find((entry) => entry.id === "orphan")?.parentId).toBe("r");
    expect(repaired.find((entry) => entry.id === "second")?.parentId).toBe("r");
    // The loop is broken by hanging one of its nodes on the root.
    const parents = new Set(
      ["x", "y"].map(
        (id) => repaired.find((entry) => entry.id === id)?.parentId,
      ),
    );
    expect(parents.has("r")).toBe(true);
  });

  it("moves nodes nested too deep up to the root", () => {
    const deep = [node("n0", null)];
    for (let index = 1; index < MINDMAP_LIMITS.maxDepth + 10; index++) {
      deep.push(node(`n${index}`, `n${index - 1}`));
    }
    const depths = mindMapDepths(normalizeMindMapNodes(deep));
    expect(Math.max(...depths.values())).toBeLessThanOrEqual(
      MINDMAP_LIMITS.maxDepth,
    );
  });
});

describe("mind map layout", () => {
  it("splits balanced maps where both sides come closest in height", () => {
    expect(rootSides([10, 10], "balanced")).toEqual([1, -1]);
    expect(rootSides([10, 10, 10], "balanced")).toEqual([1, 1, -1]);
    expect(rootSides([50, 10, 10, 10], "balanced")).toEqual([1, -1, -1, -1]);
    expect(rootSides([10, 10], "left")).toEqual([-1, -1]);
    expect(rootSides([10, 10], "right")).toEqual([1, 1]);
  });

  it("grows branches outwards and stacks siblings without overlap", () => {
    for (const layout of ["right", "left", "balanced"] as const) {
      const geometry = layoutMindMap(sample(), layout);
      const root = geometry.byId.get("root");
      expect(root).toBeDefined();
      for (const box of geometry.boxes) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(geometry.width + 1e-6);
        expect(box.y + box.height).toBeLessThanOrEqual(geometry.height + 1e-6);
        if (!box.parentId) continue;
        const parent = geometry.byId.get(box.parentId);
        if (!parent) throw new Error("parent");
        if (box.side === 1)
          expect(box.x).toBeGreaterThan(parent.x + parent.width);
        else expect(box.x + box.width).toBeLessThan(parent.x);
      }
      const boxes = geometry.boxes;
      for (const a of boxes) {
        for (const b of boxes) {
          if (a === b) continue;
          const apart =
            a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y;
          expect(apart).toBe(true);
        }
      }
      if (layout === "right")
        expect(boxes.every((box) => box.side === 1)).toBe(true);
      if (layout === "left")
        expect(
          boxes.filter((box) => box.depth > 0).every((box) => box.side === -1),
        ).toBe(true);
    }
  });

  it("centres children on their parent", () => {
    const geometry = layoutMindMap(sample(), "right");
    const a = geometry.byId.get("a");
    const a1 = geometry.byId.get("a1");
    const a2 = geometry.byId.get("a2");
    if (!a || !a1 || !a2) throw new Error("boxes");
    const middle = (a1.y + a2.y + a2.height) / 2;
    expect(middle).toBeCloseTo(a.y + a.height / 2, 5);
  });

  it("hides collapsed branches and counts them for the badge", () => {
    const nodes = setMindMapCollapsed(sample(), "a", true);
    const geometry = layoutMindMap(nodes, "right");
    expect(geometry.byId.has("a1")).toBe(false);
    expect(geometry.byId.get("a")?.hiddenCount).toBe(2);
    const toggle = mindMapTogglePoint(geometry.byId.get("a") as never);
    expect(toggle.x).toBeLessThanOrEqual(geometry.width);
  });

  it("keeps the root in place when the map is refitted", () => {
    const map = mapOf(sizeMindMapNodes(sample(), "canopy"));
    const before = mindMapRootPoint(map);
    const { nodes } = addMindMapChild(map.nodes, "b", { text: "longer topic" });
    const fitted = { ...map, ...fitMindMap(map, { nodes, layout: "left" }) };
    expect(mindMapRootPoint(fitted)).toEqual(before);
    expect(fitted.width).toBe(mindMapGeometry(fitted).width);
  });

  it("sizes topics by their words and depth", () => {
    const nodes = sizeMindMapNodes(
      [node("r", null, "A central idea"), node("k", "r", "A central idea")],
      "canopy",
      estimateTextWidth,
    );
    const [root, kid] = nodes;
    if (!root || !kid) throw new Error("nodes");
    expect(root.width).toBeGreaterThan(kid.width);
    const long = sizeMindMapNodes(
      [node("r", null, "word ".repeat(80))],
      "outline",
    )[0];
    // Long words wrap instead of running on.
    expect(long?.width).toBeLessThanOrEqual(280 + 40);
    expect(long?.height).toBeGreaterThan(60);
  });
});

describe("mind map pointer and keys", () => {
  const map = () => mapOf(sample(), { layout: "balanced" });

  it("hits topics only, never the gaps between branches", () => {
    const element = map();
    const geometry = mindMapGeometry(element);
    const b = geometry.byId.get("b");
    if (!b) throw new Error("b");
    const inside = { x: element.x + b.x + 4, y: element.y + b.y + 4 };
    expect(mindMapHitAt(element, inside)).toEqual({
      nodeId: "b",
      part: "node",
    });
    expect(hitTest(element, inside, 0)).toBe(true);
    // Straight above the root lies only the gap between its branches.
    const above = { x: element.x + geometry.rootCentre.x, y: element.y + 1 };
    expect(hitTest(element, above, 0)).toBe(false);
  });

  it("hits the collapse button of a collapsed topic", () => {
    const element = mapOf(setMindMapCollapsed(sample(), "a", true));
    const a = mindMapGeometry(element).byId.get("a");
    if (!a) throw new Error("a");
    const toggle = mindMapTogglePoint(a);
    expect(
      mindMapHitAt(element, {
        x: element.x + toggle.x,
        y: element.y + toggle.y,
      }),
    ).toEqual({ nodeId: "a", part: "toggle" });
  });

  it("walks the tree with the arrow keys", () => {
    const element = mapOf(sample(), { layout: "right" });
    // Outwards goes to the child nearest in line with the node.
    expect(mindMapNeighbour(element, "root", "right")).toBe("b");
    expect(mindMapNeighbour(element, "a", "left")).toBe("root");
    expect(mindMapNeighbour(element, "a", "down")).toBe("b");
    expect(mindMapNeighbour(element, "b", "up")).toBe("a");
    expect(mindMapNeighbour(element, "a", "right")).toMatch(/^a[12]$/);
    expect(mindMapNeighbour(element, "root", "left")).toBeNull();
    const left = mapOf(sample(), { layout: "left" });
    expect(mindMapNeighbour(left, "root", "left")).toBe("b");
    expect(mindMapNeighbour(left, "a", "right")).toBe("root");
  });

  it("drops a dragged topic onto another as a child, or beside it", () => {
    const element = mapOf(sample(), { layout: "right" });
    const { byId } = mindMapGeometry(element);
    const c = byId.get("c");
    const b = byId.get("b");
    if (!c || !b) throw new Error("boxes");
    const onto = mindMapDropTarget(element, "a1", {
      x: element.x + c.x + 5,
      y: element.y + c.y + 5,
    });
    expect(onto).toMatchObject({ parentId: "c", kind: "child" });
    const next = applyMindMapDrop(element.nodes, "a1", onto as never);
    expect(next?.find((entry) => entry.id === "a1")?.parentId).toBe("c");

    const above = mindMapDropTarget(element, "c", {
      x: element.x + b.x + b.width / 2,
      y: element.y + b.y - 2,
    });
    expect(above).toMatchObject({
      parentId: "root",
      kind: "before",
      targetId: "b",
    });
    // Into its own branch, or the root itself, is refused.
    const a1 = byId.get("a1");
    if (!a1) throw new Error("a1");
    expect(
      mindMapDropTarget(element, "a", {
        x: element.x + a1.x + 2,
        y: element.y + a1.y + 2,
      })?.parentId,
    ).not.toBe("a1");
    expect(mindMapDropTarget(element, "root", { x: 0, y: 0 })).toBeNull();
    expect(mindMapDropTarget(element, "a", { x: -5000, y: -5000 })).toBeNull();
  });
});

describe("mind map outlines", () => {
  it("reads nested lists, numbered lists, to-dos and headings", () => {
    expect(
      parseOutline(
        "# Launch\n## Marketing\n- Blog post\n  - Draft\n- [x] Video\n## Sales\n1. Calls",
      ),
    ).toEqual([
      { text: "Launch", depth: 0 },
      { text: "Marketing", depth: 1 },
      { text: "Blog post", depth: 2 },
      { text: "Draft", depth: 3 },
      { text: "Video", depth: 2 },
      { text: "Sales", depth: 1 },
      { text: "Calls", depth: 2 },
    ]);
    expect(parseOutline("Plan\n\tGoals\n\t\tShip\n\tRisks")).toEqual([
      { text: "Plan", depth: 0 },
      { text: "Goals", depth: 1 },
      { text: "Ship", depth: 2 },
      { text: "Risks", depth: 1 },
    ]);
    // A plain line at the left edge titles the list under it.
    expect(parseOutline("Launch\n- Marketing\n- Sales")).toEqual([
      { text: "Launch", depth: 0 },
      { text: "Marketing", depth: 1 },
      { text: "Sales", depth: 1 },
    ]);
    // Depth never jumps more than one level.
    expect(parseOutline("- a\n        - b").map((item) => item.depth)).toEqual([
      0, 1,
    ]);
    expect(parseOutline("- **Bold** [link](https://x.y) `code`")[0]?.text).toBe(
      "Bold link code",
    );
  });

  it("tells outlines from ordinary text", () => {
    expect(looksLikeOutline("- a\n- b")).toBe(true);
    expect(looksLikeOutline("Plan\n  Goals")).toBe(true);
    expect(looksLikeOutline("Just one line")).toBe(false);
    expect(looksLikeOutline("Two plain\nlines")).toBe(false);
  });

  it("makes one top item the root, or puts several under a new root", () => {
    const single = outlineToMindMapNodes(parseOutline("- A\n  - B\n  - C"));
    expect(single.map((entry) => entry.text)).toEqual(["A", "B", "C"]);
    expect(single[1]?.parentId).toBe(single[0]?.id);
    const several = outlineToMindMapNodes(parseOutline("- A\n- B"), "Topic");
    expect(several.map((entry) => entry.text)).toEqual(["Topic", "A", "B"]);
    expect(
      several.slice(1).every((entry) => entry.parentId === several[0]?.id),
    ).toBe(true);
  });

  it("round-trips a map through a Markdown list", () => {
    const markdown = mindMapToMarkdown(sample());
    expect(markdown).toBe("- Root\n  - a\n    - a1\n    - a2\n  - b\n  - c");
    const back = outlineToMindMapNodes(parseOutline(markdown));
    expect(mindMapToMarkdown(back)).toBe(markdown);
  });

  it("pastes an outline below a topic", () => {
    const nodes = outlineUnderNode(sample(), "b", parseOutline("- x\n  - y"));
    const x = nodes.find((entry) => entry.text === "x");
    const y = nodes.find((entry) => entry.text === "y");
    expect(x?.parentId).toBe("b");
    expect(y?.parentId).toBe(x?.id);
  });
});

describe("mind map elements", () => {
  it("validates maps from untrusted input and repairs their trees", () => {
    const parsed = parseElement({
      type: "mindmap",
      id: "m1",
      x: 10,
      y: 20,
      angle: 1.2,
      mapStyle: "nope",
      layout: "left",
      nodes: [
        { id: "r", parentId: null, text: "Root", evil: "<script>" },
        { id: "k", parentId: "r", text: 42, width: -5, height: Number.NaN },
        { id: "bad id", parentId: "r", text: "x" },
        "junk",
      ],
    });
    expect(parsed?.type).toBe("mindmap");
    if (parsed?.type !== "mindmap") throw new Error("type");
    expect(parsed.angle).toBe(0);
    expect(parsed.mapStyle).toBe("canopy");
    expect(parsed.layout).toBe("left");
    expect(parsed.nodes.map((entry) => entry.id)).toEqual(["r", "k"]);
    expect(parsed.nodes[1]?.text).toBe("");
    expect(
      parsed.nodes.every((entry) => entry.width > 0 && entry.height > 0),
    ).toBe(true);
    expect(parsed.width).toBeGreaterThan(0);
    expect("evil" in (parsed.nodes[0] as object)).toBe(false);
  });

  it("rejects maps without nodes and caps their size", () => {
    expect(parseElement({ type: "mindmap", id: "m", nodes: [] })).toBeNull();
    expect(parseElement({ type: "mindmap", id: "m" })).toBeNull();
    const many = [{ id: "r", parentId: null, text: "r" }];
    for (let index = 0; index < MINDMAP_LIMITS.maxNodes + 50; index++) {
      many.push({ id: `n${index}`, parentId: "r", text: "y".repeat(900) });
    }
    const parsed = parseElement({ type: "mindmap", id: "m", nodes: many });
    if (parsed?.type !== "mindmap") throw new Error("type");
    expect(parsed.nodes).toHaveLength(MINDMAP_LIMITS.maxNodes);
    expect(parsed.nodes[1]?.text.length).toBe(MINDMAP_LIMITS.maxNodeText);
  });

  it("keeps old boards loading: other elements parse as before", () => {
    const rect = createElement("rectangle", { id: "r1", text: "Hi" });
    expect(parseElement(rect)).toEqual(rect);
  });

  it("creates a laid-out map centred on a point", () => {
    const map = createMindMap(
      outlineToMindMapNodes(parseOutline("- A\n  - B\n  - C")),
      { x: 500, y: 300 },
      { mapStyle: "branches" },
    );
    expect(mindMapRootPoint(map)).toEqual({ x: 500, y: 300 });
    expect(map.mapStyle).toBe("branches");
    expect(map.width).toBe(mindMapGeometry(map).width);
  });

  it("feeds search and previews with every topic", () => {
    expect(extractBoardText([mapOf(sample())])).toBe("Root\na\na1\na2\nb\nc");
  });

  it("draws in every style and theme, in SVG too", () => {
    for (const mapStyle of [
      "canopy",
      "outline",
      "branches",
      "sketch",
    ] as const) {
      for (const theme of ["light", "dark"] as const) {
        const element = mapOf(setMindMapCollapsed(sample(), "a", true), {
          mapStyle,
        });
        const drawing = buildElementDrawing(element, {
          theme,
          measure: estimateTextWidth,
          background: theme === "dark" ? "#121212" : "#ffffff",
        });
        const texts = drawing.items
          .filter((item) => item.kind === "text")
          .flatMap((item) => (item.kind === "text" ? item.lines : []));
        expect(texts).toContain("Root");
        // The collapsed branch shows its count, not its topics.
        expect(texts).toContain("2");
        expect(texts).not.toContain("a1");
        const svg = renderToSvg([element], { theme });
        expect(svg).toContain(">Root</text>");
        expect(svg).not.toContain("NaN");
      }
    }
  });
});
