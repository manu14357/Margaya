// Mind map drawing: branch lines first, then the topics, then the count
// badges of collapsed topics. Everything is built from the shared layout
// (mindmap.ts) in element-local units, so canvas, SVG and PNG agree.

import type { MindMapElement, MindMapStyle } from "../elements.js";
import {
  MINDMAP_TOGGLE,
  type MindMapBox,
  mindMapGeometry,
  mindMapNodeFont,
  mindMapNodePadding,
  mindMapTogglePoint,
} from "../mindmap.js";
import { colorLuminance } from "./color.js";
import type { DrawItem, DrawingOptions, PathItem, TextItem } from "./shapes.js";
import {
  deriveSeed,
  ellipseOps,
  roundedRectOps,
  sketchCurve,
  sketchRect,
} from "./sketch.js";
import { FONT_STACKS, layoutText } from "./text.js";
import type { PathOp, RenderTheme } from "./types.js";

type Tone = { fill: string; stroke: string; text: string };

/** Colours for the light and the dark theme; never derived, always readable. */
type Themed<T> = { light: T; dark: T };

const INK: Themed<string> = { light: "#1e1e1e", dark: "#e9ecef" };

/** Root branch colours of the "branches" style (the app's chart hues). */
const BRANCH_COLORS: Themed<readonly string[]> = {
  light: ["#047857", "#2563eb", "#db2777", "#7c3aed", "#b45309", "#0d9488"],
  dark: ["#34d399", "#60a5fa", "#f472b6", "#a78bfa", "#fbbf24", "#2dd4bf"],
};

const CANOPY: Themed<{ root: Tone; first: Tone; rest: Tone; line: string }> = {
  light: {
    root: { fill: "#047857", stroke: "#047857", text: "#ffffff" },
    first: { fill: "#ecfdf5", stroke: "#6ee7b7", text: "#064e3b" },
    rest: { fill: "#ffffff", stroke: "#d4d4d8", text: "#1e1e1e" },
    line: "#86b8a4",
  },
  dark: {
    root: { fill: "#34d399", stroke: "#34d399", text: "#052e22" },
    first: { fill: "#0b2a20", stroke: "#047857", text: "#d1fae5" },
    rest: { fill: "#1f2024", stroke: "#3a3b40", text: "#e9ecef" },
    line: "#3f7a63",
  },
};

const SKETCH_ROOT: Themed<string> = { light: "#fff3bf", dark: "#4a4226" };

function pick<T>(themed: Themed<T>, theme: RenderTheme): T {
  return theme === "dark" ? themed.dark : themed.light;
}

/** The colour a branch is drawn in. */
function branchColor(
  style: MindMapStyle,
  box: MindMapBox,
  theme: RenderTheme,
): string {
  if (style === "branches") {
    const palette = pick(BRANCH_COLORS, theme);
    return box.branch < 0
      ? pick(INK, theme)
      : (palette[box.branch % palette.length] as string);
  }
  if (style === "canopy") return pick(CANOPY, theme).line;
  return pick(INK, theme);
}

function toneOf(
  style: MindMapStyle,
  box: MindMapBox,
  options: DrawingOptions,
): Tone {
  const theme = options.theme;
  const ink = pick(INK, theme);
  switch (style) {
    case "canopy": {
      const palette = pick(CANOPY, theme);
      return box.depth === 0
        ? palette.root
        : box.depth === 1
          ? palette.first
          : palette.rest;
    }
    case "outline":
      return { fill: options.background, stroke: ink, text: ink };
    case "branches":
      return {
        fill: options.background,
        stroke: box.depth === 0 ? ink : branchColor(style, box, theme),
        text: ink,
      };
    case "sketch":
      return {
        fill: box.depth === 0 ? pick(SKETCH_ROOT, theme) : options.background,
        stroke: ink,
        text: ink,
      };
  }
}

/** Where a branch leaves a node (towards its children) or enters it. */
function anchor(
  style: MindMapStyle,
  box: MindMapBox,
  end: "out" | "in",
): [number, number] {
  const outward = end === "out" ? box.side : -box.side;
  const x = outward === 1 ? box.x + box.width : box.x;
  // Underlined topics carry their branch along the underline.
  const y =
    style === "branches" && box.depth > 0
      ? box.y + box.height
      : box.y + box.height / 2;
  return [x, y];
}

function curve(from: [number, number], to: [number, number]): PathOp[] {
  const bend = (to[0] - from[0]) / 2;
  return [
    ["M", from[0], from[1]],
    ["C", from[0] + bend, from[1], to[0] - bend, to[1], to[0], to[1]],
  ];
}

function elbow(from: [number, number], to: [number, number]): PathOp[] {
  const middle = from[0] + (to[0] - from[0]) / 2;
  const dy = to[1] - from[1];
  const radius = Math.min(8, Math.abs(dy) / 2, Math.abs(middle - from[0]));
  if (radius < 0.5) {
    return [
      ["M", from[0], from[1]],
      ["L", to[0], to[1]],
    ];
  }
  const sx = Math.sign(to[0] - from[0]) || 1;
  const sy = Math.sign(dy);
  return [
    ["M", from[0], from[1]],
    ["L", middle - sx * radius, from[1]],
    ["C", middle, from[1], middle, from[1], middle, from[1] + sy * radius],
    ["L", middle, to[1] - sy * radius],
    ["C", middle, to[1], middle, to[1], middle + sx * radius, to[1]],
    ["L", to[0], to[1]],
  ];
}

/** Points along the curve between two anchors, for the hand-drawn look. */
function curvePoints(
  from: [number, number],
  to: [number, number],
): [number, number][] {
  const points: [number, number][] = [];
  const bend = (to[0] - from[0]) / 2;
  for (let step = 0; step <= 4; step++) {
    const t = step / 4;
    const u = 1 - t;
    points.push([
      u ** 3 * from[0] +
        3 * u * u * t * (from[0] + bend) +
        3 * u * t * t * (to[0] - bend) +
        t ** 3 * to[0],
      u ** 3 * from[1] +
        3 * u * u * t * from[1] +
        3 * u * t * t * to[1] +
        t ** 3 * to[1],
    ]);
  }
  return points;
}

function lineWidth(style: MindMapStyle, parent: MindMapBox): number {
  if (style === "branches")
    return parent.depth === 0 ? 4 : parent.depth === 1 ? 3 : 2;
  if (style === "outline") return 1.5;
  return parent.depth === 0 ? 2.5 : 2;
}

function branchItems(
  el: MindMapElement,
  boxes: readonly MindMapBox[],
  byId: ReadonlyMap<string, MindMapBox>,
  options: DrawingOptions,
): PathItem[] {
  const style = el.mapStyle;
  const items: PathItem[] = [];
  for (const box of boxes) {
    if (box.parentId === null) continue;
    const parent = byId.get(box.parentId);
    if (!parent) continue;
    const from = anchor(style, { ...parent, side: box.side }, "out");
    const to = anchor(style, box, "in");
    let ops: PathOp[];
    if (style === "outline") ops = elbow(from, to);
    else if (style === "sketch") {
      ops = sketchCurve(curvePoints(from, to), {
        seed: deriveSeed(el.seed, hashId(box.id)),
        level: 1,
      });
    } else ops = curve(from, to);
    // An underlined topic's line runs on under its words.
    if (style === "branches") {
      const end = box.side === 1 ? box.x + box.width : box.x;
      ops.push(["L", end, to[1]]);
    }
    items.push({
      kind: "path",
      ops,
      stroke: branchColor(style, box, options.theme),
      lineWidth: lineWidth(style, parent),
    });
  }
  return items;
}

function shapeOps(el: MindMapElement, box: MindMapBox): PathOp[] {
  const { x, y, width: w, height: h } = box;
  switch (el.mapStyle) {
    case "canopy":
      return roundedRectOps(
        x,
        y,
        w,
        h,
        box.depth === 0 ? Math.min(16, h / 2) : 8,
      );
    case "outline":
      return roundedRectOps(x, y, w, h, 4);
    case "branches":
      // Only the root has a shape: a pill.
      return roundedRectOps(x, y, w, h, h / 2);
    case "sketch":
      return sketchRect(x, y, w, h, {
        seed: deriveSeed(el.seed, hashId(box.id)),
        level: 1,
        radius: box.depth === 0 ? 14 : 10,
      });
  }
}

function nodeItems(
  el: MindMapElement,
  box: MindMapBox,
  text: string,
  options: DrawingOptions,
): DrawItem[] {
  const style = el.mapStyle;
  const tone = toneOf(style, box, options);
  const items: DrawItem[] = [];
  const boxed = !(style === "branches" && box.depth > 0);
  if (boxed) {
    const exact =
      style === "sketch"
        ? roundedRectOps(
            box.x,
            box.y,
            box.width,
            box.height,
            box.depth === 0 ? 14 : 10,
          )
        : shapeOps(el, box);
    const card: PathItem = { kind: "path", ops: exact, fill: tone.fill };
    if (style === "canopy") {
      card.shadow = {
        color:
          options.theme === "dark"
            ? "rgba(0, 0, 0, 0.35)"
            : "rgba(4, 120, 87, 0.12)",
        blur: 6,
        offsetX: 0,
        offsetY: 1,
      };
    }
    items.push(card);
    items.push({
      kind: "path",
      ops: style === "sketch" ? shapeOps(el, box) : exact,
      stroke: tone.stroke,
      lineWidth:
        style === "outline" || style === "branches"
          ? box.depth === 0
            ? 2.5
            : 1.5
          : style === "sketch"
            ? 1.5
            : 1,
    });
  }
  if (text) {
    const font = mindMapNodeFont(style, box.depth);
    const padding = mindMapNodePadding(style, box.depth);
    const inner = Math.max(1, box.width - padding.x * 2);
    const layout = layoutText(
      text,
      {
        fontSize: font.size,
        fontFamily: font.family,
        fontWeight: font.weight,
        maxWidth: inner + 0.5,
      },
      options.measure,
    );
    const item: TextItem = {
      kind: "text",
      lines: layout.lines,
      x: box.x + padding.x,
      y: box.y + (box.height - layout.height) / 2,
      width: inner,
      align: boxed ? "center" : box.side === 1 ? "left" : "right",
      font: layout.font,
      fontFamily: FONT_STACKS[font.family],
      fontSize: font.size,
      ...(font.weight ? { fontWeight: font.weight } : {}),
      lineHeight: layout.lineHeightPx,
      color: tone.text,
    };
    if (!boxed) item.y = box.y + box.height - padding.y - layout.height;
    items.push(item);
  }
  return items;
}

function badgeItems(
  el: MindMapElement,
  box: MindMapBox,
  options: DrawingOptions,
): DrawItem[] {
  if (!box.collapsed || box.childCount === 0) return [];
  const centre = mindMapTogglePoint(box);
  const fill = branchColor(el.mapStyle, box, options.theme);
  const label = box.hiddenCount > 99 ? "99+" : String(box.hiddenCount);
  const radius = MINDMAP_TOGGLE.radius + (label.length > 2 ? 3 : 0);
  const size = 10;
  return [
    {
      kind: "path",
      ops: ellipseOps(centre.x, centre.y, radius, MINDMAP_TOGGLE.radius),
      fill,
    },
    {
      kind: "text",
      lines: [label],
      x: centre.x - radius,
      y: centre.y - (size * 1.25) / 2,
      width: radius * 2,
      align: "center",
      font: `700 ${size}px ${FONT_STACKS.sans}`,
      fontFamily: FONT_STACKS.sans,
      fontSize: size,
      fontWeight: 700,
      lineHeight: size * 1.25,
      color: colorLuminance(fill) > 0.45 ? "#052e22" : "#ffffff",
    },
  ];
}

/** The drawing of a mind map in element-local units. */
export function mindMapItems(
  el: MindMapElement,
  options: DrawingOptions,
): DrawItem[] {
  const { boxes, byId } = mindMapGeometry(el);
  const text = new Map(el.nodes.map((node) => [node.id, node.text]));
  const items: DrawItem[] = branchItems(el, boxes, byId, options);
  for (const box of boxes) {
    items.push(...nodeItems(el, box, text.get(box.id) ?? "", options));
  }
  for (const box of boxes) items.push(...badgeItems(el, box, options));
  return items;
}

/** A small stable number per node id, so each node wobbles its own way. */
function hashId(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index++) {
    hash = (Math.imul(hash, 31) + id.charCodeAt(index)) | 0;
  }
  return hash;
}
