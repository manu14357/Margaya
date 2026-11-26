// Mind maps: a tree of topics stored as one element. The node list is the
// tree (each node names its parent; siblings keep their list order), and
// everything else is derived from it: node sizes come from their words, the
// layout from the sizes, and the element's box from the layout. Pure and
// shared, so the editor, the renderers and the server agree on every map.

import {
  createElement,
  type ElementOptions,
  type ElementProps,
} from "./create.js";
import type {
  FontFamily,
  MindMapElement,
  MindMapLayout,
  MindMapNode,
  MindMapStyle,
} from "./elements.js";
import { newElementId } from "./ids.js";
import { estimateTextWidth, layoutText } from "./render/text.js";
import type { MeasureText } from "./render/types.js";

export const MINDMAP_LIMITS = {
  maxNodes: 1_000,
  maxNodeText: 500,
  /** Deeper nodes are moved up to the root when a map is read. */
  maxDepth: 48,
  maxNodeSize: 4_000,
} as const;

type Point = { x: number; y: number };

// ---------------------------------------------------------------------------
// Fonts and node boxes

export type NodeFont = { family: FontFamily; size: number; weight?: number };

/** The font of a node's words at a depth (0 is the root). */
export function mindMapNodeFont(style: MindMapStyle, depth: number): NodeFont {
  const family: FontFamily = style === "sketch" ? "hand" : "sans";
  const size = depth === 0 ? 20 : depth === 1 ? 16 : 14;
  const weight = depth === 0 ? 600 : depth === 1 ? 500 : undefined;
  return weight ? { family, size, weight } : { family, size };
}

/** Space around a node's words, and how wide they may run before wrapping. */
export function mindMapNodePadding(
  style: MindMapStyle,
  depth: number,
): { x: number; y: number; minWidth: number; maxTextWidth: number } {
  if (style === "branches" && depth > 0) {
    return { x: 4, y: 5, minWidth: 40, maxTextWidth: 220 };
  }
  if (depth === 0) return { x: 20, y: 12, minWidth: 96, maxTextWidth: 280 };
  return { x: 12, y: 7, minWidth: 48, maxTextWidth: 220 };
}

/** The box a node's words need in a style, at a depth. */
export function measureMindMapNode(
  text: string,
  depth: number,
  style: MindMapStyle,
  measure: MeasureText = estimateTextWidth,
): { width: number; height: number } {
  const font = mindMapNodeFont(style, depth);
  const padding = mindMapNodePadding(style, depth);
  const layout = layoutText(
    text,
    {
      fontSize: font.size,
      fontFamily: font.family,
      fontWeight: font.weight,
      maxWidth: padding.maxTextWidth,
    },
    measure,
  );
  const textHeight = Math.max(layout.lineHeightPx, layout.height);
  return {
    width: Math.ceil(Math.max(padding.minWidth, layout.width + padding.x * 2)),
    height: Math.ceil(textHeight + padding.y * 2),
  };
}

/**
 * Nodes with their boxes measured for their depth. Nodes whose box is
 * already right are returned as they are, so an unchanged map stays equal.
 */
export function sizeMindMapNodes(
  nodes: readonly MindMapNode[],
  style: MindMapStyle,
  measure: MeasureText = estimateTextWidth,
): MindMapNode[] {
  const depths = mindMapDepths(nodes);
  return nodes.map((node) => {
    const size = measureMindMapNode(
      node.text,
      depths.get(node.id) ?? 0,
      style,
      measure,
    );
    return size.width === node.width && size.height === node.height
      ? node
      : { ...node, ...size };
  });
}

// ---------------------------------------------------------------------------
// Tree helpers

/** A new node id; ids only need to be unique inside their map. */
export function newMindMapNodeId(): string {
  return newElementId().slice(0, 12);
}

export function mindMapRoot(
  nodes: readonly MindMapNode[],
): MindMapNode | undefined {
  return nodes[0];
}

/** Children of each node in sibling order, keyed by parent id. */
export function mindMapChildren(
  nodes: readonly MindMapNode[],
): Map<string, MindMapNode[]> {
  const children = new Map<string, MindMapNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = children.get(node.parentId);
    if (list) list.push(node);
    else children.set(node.parentId, [node]);
  }
  return children;
}

export function mindMapDepths(
  nodes: readonly MindMapNode[],
): Map<string, number> {
  const depths = new Map<string, number>();
  const root = nodes[0];
  if (!root) return depths;
  const children = mindMapChildren(nodes);
  depths.set(root.id, 0);
  const queue = [root.id];
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index] as string;
    const depth = depths.get(id) ?? 0;
    for (const child of children.get(id) ?? []) {
      if (depths.has(child.id)) continue;
      depths.set(child.id, depth + 1);
      queue.push(child.id);
    }
  }
  // Nodes the root does not reach (a broken list) count as top level.
  for (const node of nodes) if (!depths.has(node.id)) depths.set(node.id, 1);
  return depths;
}

/** The node and everything below it. */
export function mindMapSubtree(
  nodes: readonly MindMapNode[],
  id: string,
): Set<string> {
  const children = mindMapChildren(nodes);
  const ids = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (ids.has(current)) continue;
    ids.add(current);
    for (const child of children.get(current) ?? []) stack.push(child.id);
  }
  return ids;
}

/** The node's ancestors, nearest first. */
export function mindMapAncestors(
  nodes: readonly MindMapNode[],
  id: string,
): MindMapNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const path: MindMapNode[] = [];
  let parentId = byId.get(id)?.parentId ?? null;
  while (parentId !== null && path.length < nodes.length) {
    const parent = byId.get(parentId);
    if (!parent) break;
    path.push(parent);
    parentId = parent.parentId;
  }
  return path;
}

type RawNode = {
  id: string;
  parentId: string | null;
  text: string;
  collapsed: boolean;
  width: number;
  height: number;
};

/**
 * A well-formed tree from nodes that may not be one: the root is the first
 * node without a parent (or the first node), it comes first, every other
 * node hangs below it, and parents that are missing, loop or nest too deep
 * are replaced by the root. Sibling order is kept.
 */
export function normalizeMindMapNodes(
  nodes: readonly RawNode[],
): MindMapNode[] {
  const unique: RawNode[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    unique.push({ ...node });
    if (unique.length >= MINDMAP_LIMITS.maxNodes) break;
  }
  if (unique.length === 0) return [];
  const root = unique.find((node) => node.parentId === null) ?? unique[0];
  if (!root) return [];
  root.parentId = null;
  const byId = new Map(unique.map((node) => [node.id, node]));
  for (const node of unique) {
    if (node === root) continue;
    if (node.parentId === null || !byId.has(node.parentId)) {
      node.parentId = root.id;
    }
  }
  // Every chain must reach the root without a loop and within the depth.
  for (const node of unique) {
    if (node === root) continue;
    const visited = new Set<string>([node.id]);
    let current = byId.get(node.parentId as string);
    let depth = 1;
    let broken = false;
    while (current && current !== root) {
      if (visited.has(current.id) || depth >= MINDMAP_LIMITS.maxDepth) {
        broken = true;
        break;
      }
      visited.add(current.id);
      depth++;
      current =
        current.parentId === null ? undefined : byId.get(current.parentId);
    }
    if (broken || !current) node.parentId = root.id;
  }
  return [root, ...unique.filter((node) => node !== root)];
}

// ---------------------------------------------------------------------------
// Editing (each returns a new node list; the input is never changed)

export type NewNode = { id?: string; text?: string };

function makeNode(parentId: string, input: NewNode = {}): MindMapNode {
  return {
    id: input.id ?? newMindMapNodeId(),
    parentId,
    text: input.text ?? "",
    collapsed: false,
    width: 0,
    height: 0,
  };
}

function expand(nodes: MindMapNode[], id: string): void {
  const index = nodes.findIndex((node) => node.id === id);
  const node = nodes[index];
  if (node?.collapsed) nodes[index] = { ...node, collapsed: false };
}

/**
 * Inserts a node under `parentId` at a sibling `index` (default: last).
 * A collapsed parent opens so the new node shows.
 */
export function insertMindMapNode(
  nodes: readonly MindMapNode[],
  parentId: string,
  index: number | null,
  input: NewNode = {},
): { nodes: MindMapNode[]; id: string } {
  if (!nodes.some((node) => node.id === parentId)) {
    return { nodes: [...nodes], id: "" };
  }
  const node = makeNode(parentId, input);
  const next = [...nodes];
  expand(next, parentId);
  const siblings = next.filter((entry) => entry.parentId === parentId);
  const at = index === null ? siblings.length : Math.max(0, index);
  if (at >= siblings.length) {
    // After the last sibling's whole branch keeps the list readable.
    const last = siblings[siblings.length - 1];
    const anchor = last ? lastInBranch(next, last.id) : parentId;
    const position = next.findIndex((entry) => entry.id === anchor);
    next.splice(position + 1, 0, node);
  } else {
    const before = siblings[at] as MindMapNode;
    next.splice(
      next.findIndex((entry) => entry.id === before.id),
      0,
      node,
    );
  }
  return { nodes: next, id: node.id };
}

/** The last list entry inside a node's branch. */
function lastInBranch(nodes: readonly MindMapNode[], id: string): string {
  const branch = mindMapSubtree(nodes, id);
  let last = id;
  for (const node of nodes) if (branch.has(node.id)) last = node.id;
  return last;
}

/** Adds a child as the last branch of `parentId` (Tab). */
export function addMindMapChild(
  nodes: readonly MindMapNode[],
  parentId: string,
  input: NewNode = {},
): { nodes: MindMapNode[]; id: string } {
  return insertMindMapNode(nodes, parentId, null, input);
}

/**
 * Adds a sibling right after `id` (Enter); the root has no siblings, so it
 * gets a child instead.
 */
export function addMindMapSibling(
  nodes: readonly MindMapNode[],
  id: string,
  input: NewNode = {},
): { nodes: MindMapNode[]; id: string } {
  const node = nodes.find((entry) => entry.id === id);
  if (!node) return { nodes: [...nodes], id: "" };
  if (node.parentId === null) return addMindMapChild(nodes, id, input);
  const siblings = nodes.filter((entry) => entry.parentId === node.parentId);
  const index = siblings.findIndex((entry) => entry.id === id);
  return insertMindMapNode(nodes, node.parentId, index + 1, input);
}

/**
 * Removes a node with its branch. The root cannot be removed (delete the
 * element instead). `focusId` is the node to select next: the previous
 * sibling, else the next one, else the parent.
 */
export function removeMindMapNode(
  nodes: readonly MindMapNode[],
  id: string,
): { nodes: MindMapNode[]; focusId: string | null } {
  const node = nodes.find((entry) => entry.id === id);
  if (!node || node.parentId === null) {
    return { nodes: [...nodes], focusId: node?.id ?? null };
  }
  const siblings = nodes.filter((entry) => entry.parentId === node.parentId);
  const index = siblings.findIndex((entry) => entry.id === id);
  const focus =
    siblings[index - 1]?.id ?? siblings[index + 1]?.id ?? node.parentId;
  const branch = mindMapSubtree(nodes, id);
  return {
    nodes: nodes.filter((entry) => !branch.has(entry.id)),
    focusId: focus,
  };
}

/**
 * Moves a node (with its branch) under `parentId` at sibling `index`, or
 * returns null when the move is impossible: the root, or a parent inside
 * the moved branch.
 */
export function moveMindMapNode(
  nodes: readonly MindMapNode[],
  id: string,
  parentId: string,
  index: number,
): MindMapNode[] | null {
  const node = nodes.find((entry) => entry.id === id);
  if (!node || node.parentId === null) return null;
  const branch = mindMapSubtree(nodes, id);
  if (branch.has(parentId) || !nodes.some((entry) => entry.id === parentId)) {
    return null;
  }
  const below = nodes.filter(
    (entry) => branch.has(entry.id) && entry.id !== id,
  );
  const rest = nodes.filter((entry) => !branch.has(entry.id));
  const placed = insertMindMapNode(rest, parentId, index, { id });
  const position = placed.nodes.findIndex((entry) => entry.id === id);
  placed.nodes.splice(position, 1, { ...node, parentId }, ...below);
  return placed.nodes;
}

export function setMindMapNodeText(
  nodes: readonly MindMapNode[],
  id: string,
  text: string,
): MindMapNode[] {
  const clean = text.slice(0, MINDMAP_LIMITS.maxNodeText);
  return nodes.map((node) =>
    node.id === id && node.text !== clean ? { ...node, text: clean } : node,
  );
}

export function setMindMapCollapsed(
  nodes: readonly MindMapNode[],
  id: string,
  collapsed: boolean,
): MindMapNode[] {
  return nodes.map((node) =>
    node.id === id && node.collapsed !== collapsed
      ? { ...node, collapsed }
      : node,
  );
}

// ---------------------------------------------------------------------------
// Layout

/** Space between a node and its children, and between sibling branches. */
export const MINDMAP_SPACING = { across: 56, between: 12, rootBetween: 20 };
/** The collapse button sits this far outside a node, with this radius. */
export const MINDMAP_TOGGLE = { gap: 14, radius: 9 };

export type MindMapBox = {
  id: string;
  parentId: string | null;
  /** Top-left corner in element-local units. */
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  /** 1: grows to the right of the root, -1: to the left (the root is 1). */
  side: 1 | -1;
  /** Index of the root branch the node belongs to; -1 for the root. */
  branch: number;
  childCount: number;
  /** Nodes hidden below a collapsed node. */
  hiddenCount: number;
  collapsed: boolean;
};

export type MindMapGeometry = {
  /** Visible nodes, parents before children. */
  boxes: MindMapBox[];
  byId: Map<string, MindMapBox>;
  width: number;
  height: number;
  /** The root's centre in element-local units. */
  rootCentre: Point;
};

/** Centre of the collapse button of a node with children. */
export function mindMapTogglePoint(box: MindMapBox): Point {
  const y = box.y + box.height / 2;
  return box.side === 1
    ? { x: box.x + box.width + MINDMAP_TOGGLE.gap, y }
    : { x: box.x - MINDMAP_TOGGLE.gap, y };
}

/**
 * Lays the tree out around its root: each branch's children are stacked
 * beside it and centred on it. Coordinates are element-local, with the
 * top-left of the laid-out tree (collapse badges included) at 0, 0.
 */
export function layoutMindMap(
  nodes: readonly MindMapNode[],
  layout: MindMapLayout,
): MindMapGeometry {
  const root = nodes[0];
  if (!root) {
    return {
      boxes: [],
      byId: new Map(),
      width: 0,
      height: 0,
      rootCentre: { x: 0, y: 0 },
    };
  }
  const children = mindMapChildren(nodes);
  const kids = (node: MindMapNode) =>
    node.collapsed ? [] : (children.get(node.id) ?? []);
  const size = (node: MindMapNode) => ({
    w: Math.max(1, finite(node.width, 48)),
    h: Math.max(1, finite(node.height, 32)),
  });

  // Heights of whole branches, bottom-up without recursion limits.
  const branchHeight = new Map<string, number>();
  const order: MindMapNode[] = [];
  const stack: MindMapNode[] = [root];
  const visited = new Set<string>();
  while (stack.length > 0) {
    const node = stack.pop() as MindMapNode;
    if (visited.has(node.id)) continue;
    visited.add(node.id);
    order.push(node);
    for (const child of kids(node)) stack.push(child);
  }
  for (let index = order.length - 1; index >= 0; index--) {
    const node = order[index] as MindMapNode;
    const list = kids(node).filter((child) => visited.has(child.id));
    const gap = MINDMAP_SPACING.between;
    const stacked = list.reduce(
      (sum, child, i) =>
        sum + (branchHeight.get(child.id) ?? 0) + (i ? gap : 0),
      0,
    );
    branchHeight.set(node.id, Math.max(size(node).h, stacked));
  }

  const rootKids = kids(root);
  const sides = rootSides(
    rootKids.map((child) => branchHeight.get(child.id) ?? 0),
    layout,
  );
  const hidden = new Map<string, number>();
  for (const node of nodes) {
    if (node.collapsed)
      hidden.set(node.id, mindMapSubtree(nodes, node.id).size - 1);
  }

  const boxes: MindMapBox[] = [];
  const placed = new Set<string>([root.id]);
  const rootSize = size(root);
  const place = (
    node: MindMapNode,
    side: 1 | -1,
    innerX: number,
    centreY: number,
    depth: number,
    branch: number,
  ) => {
    if (placed.has(node.id)) return;
    placed.add(node.id);
    const { w, h } = size(node);
    const x = side === 1 ? innerX : innerX - w;
    boxes.push(boxFor(node, x, centreY - h / 2, w, h, depth, side, branch));
    const outer = side === 1 ? x + w : x;
    stackChildren(
      kids(node),
      side,
      outer,
      centreY,
      depth + 1,
      MINDMAP_SPACING.between,
      () => branch,
    );
  };
  const stackChildren = (
    list: readonly MindMapNode[],
    side: 1 | -1,
    outerX: number,
    centreY: number,
    depth: number,
    gap: number,
    branchOf: (child: MindMapNode, index: number) => number,
  ) => {
    const total = list.reduce(
      (sum, child, i) =>
        sum + (branchHeight.get(child.id) ?? 0) + (i ? gap : 0),
      0,
    );
    let top = centreY - total / 2;
    list.forEach((child, index) => {
      const height = branchHeight.get(child.id) ?? 0;
      place(
        child,
        side,
        outerX + side * MINDMAP_SPACING.across,
        top + height / 2,
        depth,
        branchOf(child, index),
      );
      top += height + gap;
    });
  };
  const boxFor = (
    node: MindMapNode,
    x: number,
    y: number,
    w: number,
    h: number,
    depth: number,
    side: 1 | -1,
    branch: number,
  ): MindMapBox => ({
    id: node.id,
    parentId: node.parentId,
    x,
    y,
    width: w,
    height: h,
    depth,
    side,
    branch,
    childCount: (children.get(node.id) ?? []).length,
    hiddenCount: hidden.get(node.id) ?? 0,
    collapsed: node.collapsed,
  });

  boxes.push(
    boxFor(
      root,
      -rootSize.w / 2,
      -rootSize.h / 2,
      rootSize.w,
      rootSize.h,
      0,
      1,
      -1,
    ),
  );
  const indexed = rootKids.map((child, index) => ({ child, index }));
  for (const side of [1, -1] as const) {
    const list = indexed.filter((_, i) => sides[i] === side);
    stackChildren(
      list.map((entry) => entry.child),
      side,
      (side * rootSize.w) / 2,
      0,
      1,
      MINDMAP_SPACING.rootBetween,
      (_, i) => list[i]?.index ?? 0,
    );
  }

  // Shift so the tree (and every collapse badge) starts at 0, 0.
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const reach = MINDMAP_TOGGLE.radius + 2;
  for (const box of boxes) {
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
    if (box.collapsed && box.childCount > 0) {
      const toggle = mindMapTogglePoint(box);
      minX = Math.min(minX, toggle.x - reach);
      maxX = Math.max(maxX, toggle.x + reach);
    }
  }
  for (const box of boxes) {
    box.x -= minX;
    box.y -= minY;
  }
  return {
    boxes,
    byId: new Map(boxes.map((box) => [box.id, box])),
    width: maxX - minX,
    height: maxY - minY,
    rootCentre: { x: -minX, y: -minY },
  };
}

/**
 * Which side each of the root's branches grows on. Balanced splits the
 * branches, in order, where the two sides come closest in height.
 */
export function rootSides(
  heights: readonly number[],
  layout: MindMapLayout,
): (1 | -1)[] {
  if (layout === "right") return heights.map(() => 1);
  if (layout === "left") return heights.map(() => -1);
  const total = heights.reduce((sum, height) => sum + height, 0);
  let best = Math.ceil(heights.length / 2);
  let bestDiff = Number.POSITIVE_INFINITY;
  let prefix = 0;
  for (let k = 1; k <= heights.length; k++) {
    prefix += heights[k - 1] ?? 0;
    const diff = Math.abs(prefix - (total - prefix));
    if (diff <= bestDiff + 1e-9) {
      bestDiff = diff;
      best = k;
    }
  }
  return heights.map((_, index) => (index < best ? 1 : -1));
}

const geometryCache = new WeakMap<
  readonly MindMapNode[],
  { layout: MindMapLayout; geometry: MindMapGeometry }
>();

/** The laid-out map of an element (cached per node list and layout). */
export function mindMapGeometry(
  element: Pick<MindMapElement, "nodes" | "layout">,
): MindMapGeometry {
  const cached = geometryCache.get(element.nodes);
  if (cached && cached.layout === element.layout) return cached.geometry;
  const geometry = layoutMindMap(element.nodes, element.layout);
  geometryCache.set(element.nodes, { layout: element.layout, geometry });
  return geometry;
}

/** The root's centre in board units. */
export function mindMapRootPoint(element: MindMapElement): Point {
  const { rootCentre } = mindMapGeometry(element);
  return { x: element.x + rootCentre.x, y: element.y + rootCentre.y };
}

export type MindMapFit = {
  nodes: MindMapNode[];
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * The fields to write after a change to the nodes, style or layout: nodes
 * measured again and the box laid out, with the root kept where it stood
 * (or put at `rootAt`).
 */
export function fitMindMap(
  element: MindMapElement,
  change: {
    nodes?: readonly MindMapNode[];
    mapStyle?: MindMapStyle;
    layout?: MindMapLayout;
  } = {},
  options: { measure?: MeasureText; rootAt?: Point } = {},
): MindMapFit & Pick<MindMapElement, "mapStyle" | "layout"> {
  const mapStyle = change.mapStyle ?? element.mapStyle;
  const layout = change.layout ?? element.layout;
  const anchor = options.rootAt ?? mindMapRootPoint(element);
  const nodes = sizeMindMapNodes(
    change.nodes ?? element.nodes,
    mapStyle,
    options.measure,
  );
  const geometry = mindMapGeometry({ nodes, layout });
  return {
    nodes,
    mapStyle,
    layout,
    x: anchor.x - geometry.rootCentre.x,
    y: anchor.y - geometry.rootCentre.y,
    width: geometry.width,
    height: geometry.height,
  };
}

/**
 * A new, laid-out mind map element with its root centred on `rootAt`.
 * `props` sets any other field (style, colours, order...).
 */
export function createMindMap(
  nodes: readonly MindMapNode[],
  rootAt: Point,
  props: ElementProps<"mindmap"> = {},
  options: ElementOptions & { measure?: MeasureText } = {},
): MindMapElement {
  const base = createElement(
    "mindmap",
    { ...props, nodes: [...nodes] },
    options,
  );
  return {
    ...base,
    ...fitMindMap(base, {}, { measure: options.measure, rootAt }),
  };
}

// ---------------------------------------------------------------------------
// Pointer and keyboard

export type MindMapHit = { nodeId: string; part: "node" | "toggle" };

/**
 * The node (or collapse button) under a board point. Collapse buttons of
 * open nodes only count with `toggles`, since they only show while the map
 * is selected.
 */
export function mindMapHitAt(
  element: MindMapElement,
  point: Point,
  tolerance = 0,
  options: { toggles?: boolean } = {},
): MindMapHit | null {
  const geometry = mindMapGeometry(element);
  const x = point.x - element.x;
  const y = point.y - element.y;
  for (let index = geometry.boxes.length - 1; index >= 0; index--) {
    const box = geometry.boxes[index] as MindMapBox;
    if (box.childCount > 0 && (box.collapsed || options.toggles)) {
      const toggle = mindMapTogglePoint(box);
      if (
        Math.hypot(x - toggle.x, y - toggle.y) <=
        MINDMAP_TOGGLE.radius + tolerance
      ) {
        return { nodeId: box.id, part: "toggle" };
      }
    }
    if (
      x >= box.x - tolerance &&
      x <= box.x + box.width + tolerance &&
      y >= box.y - tolerance &&
      y <= box.y + box.height + tolerance
    ) {
      return { nodeId: box.id, part: "node" };
    }
  }
  return null;
}

export type MindMapDirection = "up" | "down" | "left" | "right";

/** The node an arrow key moves to from `id`, or null at the edge. */
export function mindMapNeighbour(
  element: MindMapElement,
  id: string,
  direction: MindMapDirection,
): string | null {
  const { boxes, byId } = mindMapGeometry(element);
  const from = byId.get(id);
  if (!from) return boxes[0]?.id ?? null;
  const centreY = (box: MindMapBox) => box.y + box.height / 2;
  if (direction === "left" || direction === "right") {
    const outward = direction === "right" ? 1 : -1;
    if (from.depth > 0 && from.side !== outward) return from.parentId;
    // Outward: the nearest visible child on that side.
    const kids = boxes.filter(
      (box) => box.parentId === from.id && box.side === outward,
    );
    let best: MindMapBox | null = null;
    for (const kid of kids) {
      if (
        !best ||
        Math.abs(centreY(kid) - centreY(from)) <
          Math.abs(centreY(best) - centreY(from))
      ) {
        best = kid;
      }
    }
    return best?.id ?? null;
  }
  if (from.depth === 0) return null;
  const up = direction === "up";
  let best: MindMapBox | null = null;
  for (const box of boxes) {
    if (
      box.id === from.id ||
      box.depth !== from.depth ||
      box.side !== from.side
    )
      continue;
    const delta = centreY(box) - centreY(from);
    if (up ? delta >= 0 : delta <= 0) continue;
    if (!best || Math.abs(delta) < Math.abs(centreY(best) - centreY(from))) {
      best = box;
    }
  }
  return best?.id ?? null;
}

export type MindMapDrop = {
  parentId: string;
  index: number;
  /** "child": becomes the last child of the node; "before"/"after" a sibling. */
  kind: "child" | "before" | "after";
  /** The node the drop is relative to. */
  targetId: string;
};

/** How close (board units) to a node a dragged node may land as its sibling. */
const DROP_REACH = 72;

/**
 * Where a node dragged to `point` (board units) would land: onto a node to
 * become its last child, or beside one to become its sibling. Null when it
 * would land nowhere (too far away, or inside its own branch).
 */
export function mindMapDropTarget(
  element: MindMapElement,
  draggedId: string,
  point: Point,
): MindMapDrop | null {
  const { boxes } = mindMapGeometry(element);
  const branch = mindMapSubtree(element.nodes, draggedId);
  const dragged = element.nodes.find((node) => node.id === draggedId);
  if (!dragged || dragged.parentId === null) return null;
  const x = point.x - element.x;
  const y = point.y - element.y;
  const candidates = boxes.filter((box) => !branch.has(box.id));
  for (const box of candidates) {
    if (
      x >= box.x &&
      x <= box.x + box.width &&
      y >= box.y &&
      y <= box.y + box.height
    ) {
      const count = element.nodes.filter(
        (node) => node.parentId === box.id && node.id !== draggedId,
      ).length;
      return {
        parentId: box.id,
        index: count,
        kind: "child",
        targetId: box.id,
      };
    }
  }
  let nearest: MindMapBox | null = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const box of candidates) {
    if (box.depth === 0) continue;
    const dx = Math.max(box.x - x, 0, x - (box.x + box.width));
    const dy = Math.max(box.y - y, 0, y - (box.y + box.height));
    const distance = Math.hypot(dx, dy);
    if (distance < nearestDistance) {
      nearest = box;
      nearestDistance = distance;
    }
  }
  if (!nearest || nearestDistance > DROP_REACH || nearest.parentId === null) {
    return null;
  }
  const after = y > nearest.y + nearest.height / 2;
  const siblings = element.nodes.filter(
    (node) => node.parentId === nearest.parentId && node.id !== draggedId,
  );
  const position = siblings.findIndex((node) => node.id === nearest.id);
  return {
    parentId: nearest.parentId,
    index: position + (after ? 1 : 0),
    kind: after ? "after" : "before",
    targetId: nearest.id,
  };
}

/** Applies a drop; null when it changes nothing. */
export function applyMindMapDrop(
  nodes: readonly MindMapNode[],
  draggedId: string,
  drop: MindMapDrop,
): MindMapNode[] | null {
  const moved = moveMindMapNode(nodes, draggedId, drop.parentId, drop.index);
  if (!moved) return null;
  const same =
    moved.length === nodes.length &&
    moved.every((node, index) => {
      const before = nodes[index];
      return before?.id === node.id && before.parentId === node.parentId;
    });
  return same ? null : moved;
}

// ---------------------------------------------------------------------------
// Outlines: Markdown lists and headings in, a Markdown list out

export type OutlineItem = { text: string; depth: number };

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

/** Columns of leading whitespace (a tab counts as four). */
function indentOf(line: string): number {
  let columns = 0;
  for (const char of line) {
    if (char === " ") columns++;
    else if (char === "\t") columns += 4;
    else break;
  }
  return columns;
}

/** Strips inline Markdown that means nothing on a node. */
function plainText(text: string): string {
  return text
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
}

/**
 * Reads an outline: Markdown headings, bulleted or numbered lists (nested
 * by indentation), or indented plain lines. Depths start at 0 and never
 * jump more than one level at a time.
 */
export function parseOutline(text: string): OutlineItem[] {
  const items: OutlineItem[] = [];
  const headingLevels: number[] = [];
  let headingDepth = -1;
  let indents: number[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (!raw.trim() || /^\s*(```|---+\s*$|\*\*\*+\s*$)/.test(raw)) continue;
    const trimmed = raw.trim();
    const heading = HEADING.exec(trimmed);
    // An unmarked line at the left edge titles the list below it, like a
    // heading one level under every Markdown heading.
    const title =
      !heading && !BULLET.test(trimmed) && indentOf(raw) === 0 ? trimmed : null;
    if (heading || title !== null) {
      const level = heading ? (heading[1] as string).length : 7;
      while (
        headingLevels.length > 0 &&
        (headingLevels[headingLevels.length - 1] as number) >= level
      )
        headingLevels.pop();
      headingLevels.push(level);
      headingDepth = headingLevels.length - 1;
      indents = [];
      const value = plainText(heading ? (heading[2] as string) : (title ?? ""));
      if (value) items.push({ text: value, depth: headingDepth });
      continue;
    }
    const indent = indentOf(raw);
    while (
      indents.length > 0 &&
      (indents[indents.length - 1] as number) > indent
    )
      indents.pop();
    if (
      indents.length === 0 ||
      (indents[indents.length - 1] as number) < indent
    )
      indents.push(indent);
    const bullet = BULLET.exec(trimmed);
    const value = plainText(bullet ? (bullet[1] as string) : trimmed);
    if (!value) continue;
    items.push({ text: value, depth: headingDepth + indents.length });
  }
  // Depths may only step down one level at a time.
  let previous = -1;
  const lowest = items.reduce(
    (min, item) => Math.min(min, item.depth),
    Number.POSITIVE_INFINITY,
  );
  return items
    .map((item) => {
      const depth = Math.min(item.depth - lowest, previous + 1);
      previous = depth;
      return { text: item.text.slice(0, MINDMAP_LIMITS.maxNodeText), depth };
    })
    .slice(0, MINDMAP_LIMITS.maxNodes);
}

/** Whether pasted text reads as an outline (several lines with structure). */
export function looksLikeOutline(text: string): boolean {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  if (lines.length < 2) return false;
  const marked = lines.filter((line) => {
    const trimmed = line.trim();
    return HEADING.test(trimmed) || BULLET.test(trimmed);
  }).length;
  const indented = lines.some((line) => indentOf(line) > 0);
  const flush = lines.some((line) => indentOf(line) === 0);
  return marked >= 2 || (indented && flush);
}

/** Nodes for outline items hung below `parentId` (depth 0 = its children). */
function outlineNodesUnder(
  parentId: string,
  items: readonly OutlineItem[],
  limit: number,
): MindMapNode[] {
  const nodes: MindMapNode[] = [];
  const parents: string[] = [];
  for (const item of items) {
    if (nodes.length >= limit) break;
    const depth = Math.min(Math.max(0, item.depth), parents.length);
    parents.length = depth;
    const node: MindMapNode = {
      id: newMindMapNodeId(),
      parentId: depth === 0 ? parentId : (parents[depth - 1] as string),
      text: item.text.slice(0, MINDMAP_LIMITS.maxNodeText),
      collapsed: false,
      width: 0,
      height: 0,
    };
    nodes.push(node);
    parents.push(node.id);
  }
  return nodes;
}

/**
 * Nodes for an outline. One top item becomes the root; several become the
 * branches of a root named `rootText`.
 */
export function outlineToMindMapNodes(
  items: readonly OutlineItem[],
  rootText = "",
): MindMapNode[] {
  const first = items[0];
  const single =
    first?.depth === 0 && items.filter((item) => item.depth === 0).length === 1;
  const root: MindMapNode = {
    id: newMindMapNodeId(),
    parentId: null,
    text: (single && first ? first.text : rootText).slice(
      0,
      MINDMAP_LIMITS.maxNodeText,
    ),
    collapsed: false,
    width: 0,
    height: 0,
  };
  const rest = single
    ? items.slice(1).map((item) => ({ ...item, depth: item.depth - 1 }))
    : items;
  return [
    root,
    ...outlineNodesUnder(root.id, rest, MINDMAP_LIMITS.maxNodes - 1),
  ];
}

/** Nodes with an outline added below `parentId` (pasting into a node). */
export function outlineUnderNode(
  nodes: readonly MindMapNode[],
  parentId: string,
  items: readonly OutlineItem[],
): MindMapNode[] {
  if (!nodes.some((node) => node.id === parentId) || items.length === 0) {
    return [...nodes];
  }
  const added = outlineNodesUnder(
    parentId,
    items,
    Math.max(0, MINDMAP_LIMITS.maxNodes - nodes.length),
  );
  const next = [...nodes];
  const index = nodes.findIndex(
    (node) => node.id === lastInBranch(nodes, parentId),
  );
  next.splice(index + 1, 0, ...added);
  return setMindMapCollapsed(next, parentId, false);
}

/** The map as a nested Markdown list, root first. */
export function mindMapToMarkdown(nodes: readonly MindMapNode[]): string {
  const root = nodes[0];
  if (!root) return "";
  const children = mindMapChildren(nodes);
  const lines: string[] = [];
  const stack: { node: MindMapNode; depth: number }[] = [
    { node: root, depth: 0 },
  ];
  while (stack.length > 0) {
    const { node, depth } = stack.pop() as { node: MindMapNode; depth: number };
    const text = node.text.replace(/\s*\n\s*/g, " ").trim();
    lines.push(`${"  ".repeat(depth)}- ${text}`);
    const list = children.get(node.id) ?? [];
    for (let index = list.length - 1; index >= 0; index--) {
      stack.push({ node: list[index] as MindMapNode, depth: depth + 1 });
    }
  }
  return lines.join("\n");
}

/** All words of a map, one node per line, root first (search, AI, previews). */
export function mindMapText(nodes: readonly MindMapNode[]): string {
  return nodes
    .map((node) => node.text.trim())
    .filter(Boolean)
    .join("\n");
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}
