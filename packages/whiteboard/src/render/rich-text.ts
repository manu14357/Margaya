// Lays rich text (see ../rich-text.ts) out into display items: one text item
// per run of same-styled words on a line, plus paths for list markers, to-do
// boxes, quote bars, code backgrounds and underlines. The canvas and SVG
// renderers replay the items, and the editor sizes notes and text from the
// same layout, so the board, exports and previews agree.

import type { FontFamily, TextAlign } from "../elements.js";
import {
  LIST_BLOCK_TYPES,
  listNumbers,
  type RichBlock,
  type RichMark,
} from "../rich-text.js";
import { themeColor, withAlpha } from "./color.js";
import type { DrawItem, PathItem, TextItem } from "./shapes.js";
import { ellipseOps, polylineOps, rectOps, roundedRectOps } from "./sketch.js";
import { FONT_STACKS } from "./text.js";
import type { MeasureText, PathOp, RenderTheme } from "./types.js";

export type RichLayoutOptions = {
  /** Wrap width; Infinity (or <= 0) breaks lines only where the text does. */
  maxWidth: number;
  /** Size of body text; headings and code scale from it. */
  fontSize: number;
  fontFamily: FontFamily | string;
  align: TextAlign;
  /** Text colour, already themed. */
  color: string;
  theme: RenderTheme;
  measure: MeasureText;
};

export type RichLayout = {
  items: DrawItem[];
  /** Widest line including list gutters (the wrap width when it is finite). */
  width: number;
  height: number;
};

/** Heading sizes as multiples of the body size, level 1 first. */
export const HEADING_SCALE = [2, 1.6, 1.35, 1.15, 1, 0.9] as const;
/** Line height of body text, as a multiple of its size. */
export const RICH_LINE_HEIGHT = 1.4;
const HEADING_LINE_HEIGHT = 1.25;
const CODE_SCALE = 0.9;

type RunStyle = {
  family: string;
  size: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  color: string;
};

type Fragment = { text: string; width: number; style: RunStyle };

type Line = {
  fragments: Fragment[];
  width: number;
  /** Tallest run on the line, in board units. */
  size: number;
};

type BlockLayout = {
  block: RichBlock;
  number: number;
  lines: Line[];
  /** Left edge of the text, after list gutters and quote bars. */
  left: number;
  /** Width the lines were wrapped to (Infinity when unwrapped). */
  available: number;
  lineFactor: number;
  baseSize: number;
  top: number;
  height: number;
};

function fontOf(style: RunStyle): string {
  const size = Math.round(style.size * 100) / 100;
  const stack =
    style.family in FONT_STACKS
      ? FONT_STACKS[style.family as FontFamily]
      : FONT_STACKS.sans;
  return `${style.italic ? "italic " : ""}${style.weight !== 400 ? `${style.weight} ` : ""}${size}px ${stack}`;
}

const styleKey = (style: RunStyle) =>
  `${style.family}|${style.size}|${style.weight}|${style.italic}|${style.underline}|${style.strike}|${style.code}|${style.color}`;

function blockBase(
  block: RichBlock,
  options: RichLayoutOptions,
): { size: number; weight: number; family: string; factor: number } {
  const base = options.fontSize;
  if (block.type === "heading") {
    const level = Math.min(6, Math.max(1, block.level ?? 1));
    return {
      size: base * (HEADING_SCALE[level - 1] ?? 1),
      weight: level <= 3 ? 700 : 600,
      family: options.fontFamily,
      factor: HEADING_LINE_HEIGHT,
    };
  }
  if (block.type === "code") {
    return {
      size: base * CODE_SCALE,
      weight: 400,
      family: "mono",
      factor: RICH_LINE_HEIGHT,
    };
  }
  return {
    size: base,
    weight: 400,
    family: options.fontFamily,
    factor: RICH_LINE_HEIGHT,
  };
}

function runStyle(
  block: RichBlock,
  marks: readonly RichMark[] | undefined,
  link: string | undefined,
  base: ReturnType<typeof blockBase>,
  options: RichLayoutOptions,
): RunStyle {
  const has = (mark: RichMark) => marks?.includes(mark) ?? false;
  const code = has("code") && block.type !== "code";
  const done = block.type === "todo" && block.checked === true;
  let color = options.color;
  if (link) color = themeColor("#1971c2", options.theme);
  else if (done || (block.type === "heading" && (block.level ?? 1) === 6))
    color = withAlpha(options.color, done ? 0.5 : 0.75);
  return {
    family: code ? "mono" : base.family,
    size: code ? base.size * CODE_SCALE : base.size,
    weight: has("bold") ? 700 : base.weight,
    italic: has("italic"),
    underline: has("underline") || Boolean(link),
    strike: has("strike") || done,
    code,
    color,
  };
}

/** Splits words that alone are wider than the line, character by character. */
function splitWord(
  word: string,
  width: number,
  measure: (text: string) => number,
): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const char of Array.from(word)) {
    if (current && measure(current + char) > width) {
      pieces.push(current);
      current = char;
    } else current += char;
  }
  if (current) pieces.push(current);
  return pieces;
}

function breakLines(
  block: RichBlock,
  base: ReturnType<typeof blockBase>,
  available: number,
  options: RichLayoutOptions,
): Line[] {
  const widths = new Map<string, number>();
  const measureWith = (text: string, font: string) => {
    const key = `${font}\u0000${text}`;
    let width = widths.get(key);
    if (width === undefined) {
      width = options.measure(text, font);
      if (!Number.isFinite(width) || width < 0) width = 0;
      widths.set(key, width);
    }
    return width;
  };
  const lines: Line[] = [];
  let line: Line = { fragments: [], width: 0, size: 0 };
  // Spaces after a wrap are dropped; spaces after a typed line break stay.
  let softStart = false;
  const hasWords = () => line.fragments.some((part) => part.text.trim());
  const finish = (soft: boolean) => {
    // Trailing spaces never count towards the width of a wrapped line.
    while (line.fragments.length > 0) {
      const last = line.fragments[line.fragments.length - 1] as Fragment;
      const trimmed = last.text.replace(/\s+$/, "");
      if (trimmed === last.text) break;
      line.width -= last.width;
      if (!trimmed) {
        line.fragments.pop();
        continue;
      }
      const font = fontOf(last.style);
      const width = measureWith(trimmed, font);
      line.fragments[line.fragments.length - 1] = {
        ...last,
        text: trimmed,
        width,
      };
      line.width += width;
      break;
    }
    if (line.size === 0) line.size = base.size;
    lines.push(line);
    line = { fragments: [], width: 0, size: 0 };
    softStart = soft;
  };
  const push = (text: string, width: number, style: RunStyle) => {
    const last = line.fragments[line.fragments.length - 1];
    if (last && styleKey(last.style) === styleKey(style)) {
      line.fragments[line.fragments.length - 1] = {
        ...last,
        text: last.text + text,
        width: last.width + width,
      };
    } else line.fragments.push({ text, width, style });
    line.width += width;
    line.size = Math.max(line.size, style.size);
  };
  const wraps = Number.isFinite(available) && available > 0;
  for (const span of block.spans) {
    const style = runStyle(block, span.marks, span.link, base, options);
    const font = fontOf(style);
    const tokens = span.text.match(/\n|[^\S\n]+|[^\s]+/g) ?? [];
    for (const token of tokens) {
      if (token === "\n") {
        finish(false);
        continue;
      }
      const width = measureWith(token, font);
      if (/^\s+$/.test(token)) {
        if (softStart && line.fragments.length === 0) continue;
        push(token, width, style);
        continue;
      }
      softStart = false;
      if (!wraps || line.width + width <= available) {
        push(token, width, style);
        continue;
      }
      if (hasWords()) finish(true);
      line.fragments = line.fragments.filter((part) => part.text.trim());
      line.width = line.fragments.reduce((sum, part) => sum + part.width, 0);
      if (width <= available) {
        push(token, width, style);
        continue;
      }
      // A word wider than the whole line breaks between its characters.
      const pieces = splitWord(token, available, (text) =>
        measureWith(text, font),
      );
      pieces.forEach((piece, index) => {
        if (index > 0) finish(true);
        push(piece, measureWith(piece, font), style);
      });
    }
  }
  finish(false);
  return lines;
}

function gutterOf(block: RichBlock, base: number): number {
  if (LIST_BLOCK_TYPES.has(block.type)) {
    return ((block.indent ?? 0) + 1) * base * 1.5;
  }
  if (block.type === "quote") return base * 0.9;
  if (block.type === "code") return base * 0.6;
  return 0;
}

/** Space above a block, after the one before it. */
function gapBefore(block: RichBlock, previous: RichBlock, base: number) {
  if (block.type === "heading") return base * 0.6;
  if (LIST_BLOCK_TYPES.has(block.type) && LIST_BLOCK_TYPES.has(previous.type))
    return base * 0.15;
  if (block.type === previous.type && block.type === "quote") return 0;
  return base * 0.4;
}

const CHECK_SCALE = 0.85;

function markerItems(
  layout: BlockLayout,
  lineLeft: number,
  options: RichLayoutOptions,
): DrawItem[] {
  const { block } = layout;
  const first = layout.lines[0];
  if (!first) return [];
  const size = layout.baseSize;
  const lineHeight = first.size * layout.lineFactor;
  const middle = layout.top + lineHeight / 2;
  const slot = size * 1.5;
  const x = lineLeft - slot;
  if (block.type === "bulleted") {
    const r = size * 0.16;
    const cx = x + slot / 2;
    const depth = (block.indent ?? 0) % 3;
    if (depth === 2) {
      return [
        {
          kind: "path",
          ops: rectOps(cx - r, middle - r, r * 2, r * 2),
          fill: options.color,
        },
      ];
    }
    return [
      depth === 0
        ? {
            kind: "path",
            ops: ellipseOps(cx, middle, r, r),
            fill: options.color,
          }
        : {
            kind: "path",
            ops: ellipseOps(cx, middle, r, r),
            stroke: options.color,
            lineWidth: Math.max(1, size / 16),
          },
    ];
  }
  if (block.type === "numbered") {
    const font = fontOf({
      family: options.fontFamily,
      size,
      weight: 400,
      italic: false,
      underline: false,
      strike: false,
      code: false,
      color: options.color,
    });
    const item: TextItem = {
      kind: "text",
      lines: [`${layout.number}.`],
      x,
      y: layout.top,
      width: slot - size * 0.35,
      align: "right",
      font,
      fontFamily:
        FONT_STACKS[options.fontFamily as FontFamily] ?? FONT_STACKS.sans,
      fontSize: size,
      lineHeight,
      color: options.color,
    };
    return [item];
  }
  if (block.type === "todo") {
    const box = size * CHECK_SCALE;
    const bx = x + (slot - box) / 2 - size * 0.1;
    const by = middle - box / 2;
    const checked = block.checked === true;
    const items: PathItem[] = [
      {
        kind: "path",
        ops: roundedRectOps(bx, by, box, box, box * 0.2),
        ...(checked
          ? { fill: themeColor("#2f9e44", options.theme) }
          : { stroke: withAlpha(options.color, 0.6) }),
        lineWidth: Math.max(1, size / 14),
      },
    ];
    if (checked) {
      items.push({
        kind: "path",
        ops: polylineOps(
          [
            [bx + box * 0.22, by + box * 0.52],
            [bx + box * 0.42, by + box * 0.72],
            [bx + box * 0.78, by + box * 0.3],
          ],
          false,
        ),
        stroke: "#ffffff",
        lineWidth: Math.max(1.5, size / 9),
      });
    }
    return items;
  }
  return [];
}

/** The items moved by (dx, dy). */
export function shiftItems(
  items: readonly DrawItem[],
  dx: number,
  dy: number,
): DrawItem[] {
  if (dx === 0 && dy === 0) return [...items];
  return items.map((item): DrawItem => {
    if (item.kind !== "path")
      return { ...item, x: item.x + dx, y: item.y + dy };
    return {
      ...item,
      ops: item.ops.map((op): PathOp => {
        switch (op[0]) {
          case "M":
          case "L":
            return [op[0], op[1] + dx, op[2] + dy];
          case "C":
            return [
              "C",
              op[1] + dx,
              op[2] + dy,
              op[3] + dx,
              op[4] + dy,
              op[5] + dx,
              op[6] + dy,
            ];
          default:
            return op;
        }
      }),
    };
  });
}

/**
 * The box free text with formatted words takes: as wide as its longest line
 * when it sizes itself, else its own width; as tall as its words, and never
 * less than one line.
 */
export function richTextSize(
  blocks: readonly RichBlock[],
  options: Omit<RichLayoutOptions, "color" | "theme" | "align"> & {
    autoSize: boolean;
  },
): { width: number; height: number } {
  const layout = layoutRichText(blocks, {
    ...options,
    maxWidth: options.autoSize ? Number.POSITIVE_INFINITY : options.maxWidth,
    align: "left",
    color: "#000000",
    theme: "light",
  });
  const line = options.fontSize * RICH_LINE_HEIGHT;
  return {
    width: options.autoSize
      ? Math.max(1, Math.ceil(layout.width))
      : options.maxWidth,
    height: Math.ceil(Math.max(line, layout.height)),
  };
}

/**
 * Lays rich text out from (0, 0). With a finite `maxWidth` the lines wrap
 * and align inside it; without one they align inside the widest line.
 */
export function layoutRichText(
  blocks: readonly RichBlock[],
  options: RichLayoutOptions,
): RichLayout {
  const fontSize =
    Number.isFinite(options.fontSize) && options.fontSize > 0
      ? options.fontSize
      : 16;
  const opts = { ...options, fontSize };
  const wraps = Number.isFinite(options.maxWidth) && options.maxWidth > 0;
  const numbers = listNumbers(blocks);
  const layouts: BlockLayout[] = [];
  let y = 0;
  let width = 0;
  blocks.forEach((block, index) => {
    const base = blockBase(block, opts);
    const previous = blocks[index - 1];
    if (previous) y += gapBefore(block, previous, fontSize);
    const left = gutterOf(block, fontSize);
    const pad = block.type === "code" ? fontSize * 0.6 : 0;
    const available = wraps
      ? Math.max(1, options.maxWidth - left - pad)
      : Number.POSITIVE_INFINITY;
    const lines = breakLines(block, base, available, opts);
    const top = y + (block.type === "code" ? pad / 2 : 0);
    let height = 0;
    for (const line of lines) {
      height += line.size * base.factor;
      width = Math.max(width, left + line.width + pad);
    }
    layouts.push({
      block,
      number: numbers[index] ?? 0,
      lines,
      left,
      available,
      lineFactor: base.factor,
      baseSize: base.size,
      top,
      height,
    });
    y = top + height + (block.type === "code" ? pad / 2 : 0);
  });
  const boxWidth = wraps ? options.maxWidth : width;
  const items: DrawItem[] = [];
  for (const layout of layouts) {
    const { block } = layout;
    const pad = block.type === "code" ? fontSize * 0.6 : 0;
    if (block.type === "code") {
      items.push({
        kind: "path",
        ops: roundedRectOps(
          0,
          layout.top - pad / 2,
          Math.max(1, boxWidth),
          layout.height + pad,
          Math.min(6, fontSize * 0.3),
        ),
        fill: withAlpha(opts.color, 0.08),
      });
    }
    if (block.type === "quote") {
      const bar = Math.max(2, fontSize * 0.15);
      items.push({
        kind: "path",
        ops: rectOps(0, layout.top, bar, layout.height),
        fill: withAlpha(opts.color, 0.3),
      });
    }
    const span = (
      Number.isFinite(layout.available)
        ? layout.available
        : boxWidth - layout.left - pad
    ) as number;
    let lineTop = layout.top;
    layout.lines.forEach((line, lineIndex) => {
      const lineHeight = line.size * layout.lineFactor;
      const free = Math.max(0, span - line.width);
      // Code keeps its own left edge; everything else follows the alignment.
      const shift =
        block.type === "code"
          ? 0
          : opts.align === "center"
            ? free / 2
            : opts.align === "right"
              ? free
              : 0;
      let x = layout.left + shift;
      if (lineIndex === 0) {
        items.push(...markerItems({ ...layout, top: lineTop }, x, opts));
      }
      for (const fragment of line.fragments) {
        items.push(
          ...fragmentItems(fragment, x, lineTop, lineHeight, opts.theme),
        );
        x += fragment.width;
      }
      lineTop += lineHeight;
    });
  }
  return { items, width: wraps ? options.maxWidth : width, height: y };
}

function fragmentItems(
  fragment: Fragment,
  x: number,
  top: number,
  lineHeight: number,
  theme: RenderTheme,
): DrawItem[] {
  const { style } = fragment;
  const items: DrawItem[] = [];
  const baseline = top + lineHeight / 2 + style.size * 0.35;
  if (style.code && fragment.text.trim()) {
    items.push({
      kind: "path",
      ops: roundedRectOps(
        x - 2,
        baseline - style.size * 0.85,
        fragment.width + 4,
        style.size * 1.15,
        Math.min(4, style.size * 0.25),
      ),
      fill: withAlpha(themeColor("#868e96", theme), 0.18),
    });
  }
  const text: TextItem = {
    kind: "text",
    lines: [fragment.text],
    x,
    y: top,
    width: fragment.width,
    align: "left",
    font: fontOf(style),
    fontFamily:
      style.family in FONT_STACKS
        ? FONT_STACKS[style.family as FontFamily]
        : FONT_STACKS.sans,
    fontSize: style.size,
    ...(style.weight !== 400 ? { fontWeight: style.weight } : {}),
    ...(style.italic ? { fontStyle: "italic" as const } : {}),
    lineHeight,
    color: style.color,
  };
  items.push(text);
  const thickness = Math.max(1, style.size / 14);
  const lines: PathOp[] = [];
  if (style.underline) {
    const ly = baseline + style.size * 0.12;
    lines.push(["M", x, ly], ["L", x + fragment.width, ly]);
  }
  if (style.strike) {
    const ly = baseline - style.size * 0.3;
    lines.push(["M", x, ly], ["L", x + fragment.width, ly]);
  }
  if (lines.length > 0 && fragment.width > 0) {
    items.push({
      kind: "path",
      ops: lines,
      stroke: style.color,
      lineWidth: thickness,
    });
  }
  return items;
}
