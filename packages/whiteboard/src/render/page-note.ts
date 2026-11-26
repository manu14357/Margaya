// The display list of a page note: a page element shown as the page itself
// (PageElement.display "note"), the way a page's canvas shows its page. A
// sheet with the page's icon and title on top and its content below, laid
// out with the rich-text layout notes use. The user sizes the sheet; what
// does not fit is cut at a line and marked with an ellipsis.

import type { PageElement } from "../elements.js";
import { type RichBlock, richFromPlainText } from "../rich-text.js";
import { layoutRichText, shiftItems } from "./rich-text.js";
import type { DrawItem, PathItem, TextItem } from "./shapes.js";
import { roundedRectOps } from "./sketch.js";
import { FONT_STACKS, layoutText } from "./text.js";
import type { MeasureText, PageCardData, RenderTheme } from "./types.js";

type PageNoteOptions = {
  theme: RenderTheme;
  measure: MeasureText;
  /** Live data; null draws the loading sheet. */
  page: PageCardData | null | undefined;
};

export const PAGE_NOTE_PADDING = 28;
/** Body text size; headings scale from it. */
export const PAGE_NOTE_FONT_SIZE = 15;
const ICON = 28;
const TITLE_SIZE = 24;
const GAP = 14;

/** A new page note's size: about a page column, a screen tall. */
export const PAGE_NOTE_SIZE = { width: 680, height: 880 } as const;

const finite = (value: number) => (Number.isFinite(value) ? value : 0);

function palette(theme: RenderTheme) {
  return theme === "dark"
    ? {
        sheet: "#1b1c20",
        border: "#3a3b40",
        text: "#e9ecef",
        muted: "#9aa0a6",
        rule: "#2e3035",
        skeleton: "#2e3035",
        shadow: "rgba(0, 0, 0, 0.45)",
      }
    : {
        sheet: "#ffffff",
        border: "#dee2e6",
        text: "#1e1e1e",
        muted: "#868e96",
        rule: "#e9ecef",
        skeleton: "#e9ecef",
        shadow: "rgba(0, 0, 0, 0.1)",
      };
}

function text(
  lines: string[],
  x: number,
  y: number,
  width: number,
  size: number,
  font: string,
  color: string,
  lineHeight: number,
  weight?: number,
): TextItem {
  return {
    kind: "text",
    lines,
    x,
    y,
    width,
    align: "left",
    font,
    fontFamily: FONT_STACKS.sans,
    fontSize: size,
    ...(weight ? { fontWeight: weight } : {}),
    lineHeight,
    color,
  };
}

/** The blocks a note draws: the page's content, else its excerpt. */
function blocksOf(page: PageCardData): readonly RichBlock[] {
  if (page.blocks) return page.blocks;
  return page.excerpt ? richFromPlainText(page.excerpt) : [];
}

type Header = { items: DrawItem[]; bottom: number };

function header(
  el: PageElement,
  page: PageCardData,
  options: PageNoteOptions,
): Header {
  const colors = palette(options.theme);
  const w = Math.max(0, finite(el.width));
  const items: DrawItem[] = [];
  const icon = page.icon?.trim();
  let x = PAGE_NOTE_PADDING;
  if (icon) {
    items.push(
      text(
        [icon],
        x,
        PAGE_NOTE_PADDING,
        ICON,
        ICON * 0.82,
        `${ICON * 0.82}px ${FONT_STACKS.sans}`,
        colors.text,
        ICON,
      ),
    );
    x += ICON + 10;
  }
  const titleWidth = Math.max(1, w - x - PAGE_NOTE_PADDING);
  const title = layoutText(
    page.title.replace(/\s+/g, " ").trim(),
    {
      fontSize: TITLE_SIZE,
      fontFamily: "sans",
      maxWidth: titleWidth,
      maxLines: 2,
      fontWeight: 700,
    },
    options.measure,
  );
  const titleY =
    icon && title.lines.length === 1
      ? PAGE_NOTE_PADDING + (ICON - title.lineHeightPx) / 2
      : PAGE_NOTE_PADDING;
  items.push(
    text(
      title.lines,
      x,
      titleY,
      titleWidth,
      TITLE_SIZE,
      title.font,
      page.unavailable ? colors.muted : colors.text,
      title.lineHeightPx,
      700,
    ),
  );
  const ruleY =
    Math.max(icon ? PAGE_NOTE_PADDING + ICON : 0, titleY + title.height) + GAP;
  items.push({
    kind: "path",
    ops: [
      ["M", PAGE_NOTE_PADDING, ruleY],
      ["L", Math.max(PAGE_NOTE_PADDING, w - PAGE_NOTE_PADDING), ruleY],
    ],
    stroke: colors.rule,
    lineWidth: 1,
  });
  return { items, bottom: ruleY + GAP };
}

function bodyLayout(
  blocks: readonly RichBlock[],
  width: number,
  options: PageNoteOptions,
) {
  return layoutRichText(blocks, {
    maxWidth: Math.max(1, width - PAGE_NOTE_PADDING * 2),
    fontSize: PAGE_NOTE_FONT_SIZE,
    fontFamily: "sans",
    align: "left",
    color: palette(options.theme).text,
    theme: options.theme,
    measure: options.measure,
  });
}

/** The lowest y an item reaches, in its own units. */
function bottomOf(item: DrawItem): number {
  if (item.kind === "text") return item.y + item.lines.length * item.lineHeight;
  if (item.kind === "image") return item.y + item.height;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const op of item.ops) {
    if (op[0] === "M" || op[0] === "L") bottom = Math.max(bottom, op[2]);
    else if (op[0] === "C") bottom = Math.max(bottom, op[2], op[4], op[6]);
  }
  return bottom;
}

function skeleton(w: number, colors: ReturnType<typeof palette>): PathItem[] {
  const inner = Math.max(1, w - PAGE_NOTE_PADDING * 2);
  const bar = (y: number, width: number, height: number): PathItem => ({
    kind: "path",
    ops: roundedRectOps(
      PAGE_NOTE_PADDING,
      y,
      Math.max(1, width),
      height,
      height / 2,
    ),
    fill: colors.skeleton,
  });
  return [
    bar(PAGE_NOTE_PADDING, inner * 0.55, 22),
    bar(PAGE_NOTE_PADDING + 48, inner, 12),
    bar(PAGE_NOTE_PADDING + 70, inner * 0.92, 12),
    bar(PAGE_NOTE_PADDING + 92, inner * 0.7, 12),
  ];
}

export function pageNoteItems(
  el: PageElement,
  options: PageNoteOptions,
): DrawItem[] {
  const w = Math.max(0, finite(el.width));
  const h = Math.max(0, finite(el.height));
  const colors = palette(options.theme);
  const items: DrawItem[] = [
    {
      kind: "path",
      ops: roundedRectOps(0, 0, w, h, Math.min(12, w / 2, h / 2)),
      fill: colors.sheet,
      stroke: colors.border,
      lineWidth: 1,
      shadow: { color: colors.shadow, blur: 18, offsetX: 0, offsetY: 6 },
    },
  ];
  const page = options.page;
  if (!page) {
    items.push(...skeleton(w, colors));
    return items;
  }
  const head = header(el, page, options);
  items.push(...head.items);
  if (page.unavailable) return items;

  const limit = h - PAGE_NOTE_PADDING;
  const body = bodyLayout(blocksOf(page), w, options);
  let cut = Boolean(page.truncated);
  for (const item of shiftItems(body.items, PAGE_NOTE_PADDING, head.bottom)) {
    if (bottomOf(item) > limit) {
      cut = true;
      continue;
    }
    items.push(item);
  }
  if (cut && limit - head.bottom > PAGE_NOTE_FONT_SIZE) {
    items.push(
      text(
        ["…"],
        PAGE_NOTE_PADDING,
        Math.max(head.bottom, limit - PAGE_NOTE_FONT_SIZE * 1.2),
        Math.max(1, w - PAGE_NOTE_PADDING * 2),
        PAGE_NOTE_FONT_SIZE,
        `${PAGE_NOTE_FONT_SIZE}px ${FONT_STACKS.sans}`,
        colors.muted,
        PAGE_NOTE_FONT_SIZE * 1.2,
        700,
      ),
    );
  }
  return items;
}

/**
 * The top-level page block under element-local `y`, or null above the
 * content, below it, or when the note has no content of its own. Finds the
 * first block whose layout reaches `y` by laying out prefixes (a binary
 * search, so a long page costs a few layouts, not one per block).
 */
export function pageNoteBlockAt(
  el: PageElement,
  page: PageCardData | null | undefined,
  measure: MeasureText,
  y: number,
): number | null {
  if (!page || page.unavailable || !page.blocks || !page.blockSources) {
    return null;
  }
  const blocks = page.blocks;
  if (blocks.length === 0) return null;
  const options: PageNoteOptions = { theme: "light", measure, page };
  const top = header(el, page, options).bottom;
  const local = y - top;
  if (local < 0) return null;
  const w = Math.max(0, finite(el.width));
  const heightOf = (count: number) =>
    bodyLayout(blocks.slice(0, count), w, options).height;
  if (local > heightOf(blocks.length)) return null;
  let low = 1;
  let high = blocks.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (heightOf(mid) >= local) high = mid;
    else low = mid + 1;
  }
  return page.blockSources[low - 1] ?? null;
}

// Content signatures are cached per data object: a page's blocks are
// rebuilt only when the page changes, and drawing asks on every frame.
const signatures = new WeakMap<object, string>();

function hashOf(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index++) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

/** A short signature of a page note's content, for drawing caches. */
export function pageNoteSignature(page: PageCardData): string {
  if (!page.blocks) return "";
  const cached = signatures.get(page.blocks);
  if (cached !== undefined) return cached;
  const signature = `${page.blocks.length}:${page.truncated ? 1 : 0}:${hashOf(
    JSON.stringify(page.blocks),
  )}`;
  signatures.set(page.blocks, signature);
  return signature;
}
