// The display list of a page card: the page's icon, title and the start of
// its text, drawn from live page data the caller resolves. Element-local
// units, like every builder, so the canvas and SVG renderers draw it alike.

import type { PageElement } from "../elements.js";
import { pageNoteItems, pageNoteSignature } from "./page-note.js";
import type { DrawItem, PathItem, TextItem } from "./shapes.js";
import { roundedRectOps } from "./sketch.js";
import { FONT_STACKS, layoutText } from "./text.js";
import type { MeasureText, PageCardData, RenderTheme } from "./types.js";

type PageCardOptions = {
  theme: RenderTheme;
  measure: MeasureText;
  /** Live data; null draws the loading card. */
  page: PageCardData | null | undefined;
};

const PAD = 14;
const ICON = 22;
const TITLE_SIZE = 15;
const EXCERPT_SIZE = 12;

const finite = (value: number) => (Number.isFinite(value) ? value : 0);

function palette(theme: RenderTheme) {
  return theme === "dark"
    ? {
        card: "#1f2024",
        border: "#3a3b40",
        text: "#e9ecef",
        muted: "#9aa0a6",
        skeleton: "#2e3035",
        shadow: "rgba(0, 0, 0, 0.4)",
      }
    : {
        card: "#ffffff",
        border: "#dee2e6",
        text: "#1e1e1e",
        muted: "#868e96",
        skeleton: "#e9ecef",
        shadow: "rgba(0, 0, 0, 0.08)",
      };
}

/** A sheet with a folded corner and three text lines, as the page glyph. */
function pageGlyph(x: number, y: number, size: number, ink: string) {
  const w = size * 0.72;
  const h = size;
  const left = x + (size - w) / 2;
  const fold = w * 0.34;
  const stroke = { stroke: ink, lineWidth: Math.max(1, size / 14) };
  const items: PathItem[] = [
    {
      kind: "path",
      ops: [
        ["M", left, y],
        ["L", left + w - fold, y],
        ["L", left + w, y + fold],
        ["L", left + w, y + h],
        ["L", left, y + h],
        ["Z"],
      ],
      ...stroke,
    },
    {
      kind: "path",
      ops: [
        ["M", left + w - fold, y],
        ["L", left + w - fold, y + fold],
        ["L", left + w, y + fold],
      ],
      ...stroke,
    },
  ];
  for (let row = 0; row < 3; row++) {
    const lineY = y + h * (0.48 + row * 0.16);
    const lineW = row === 2 ? w * 0.36 : w * 0.56;
    items.push({
      kind: "path",
      ops: [
        ["M", left + w * 0.22, lineY],
        ["L", left + w * 0.22 + lineW, lineY],
      ],
      ...stroke,
    });
  }
  return items;
}

function textBlock(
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

export function pageCardItems(
  el: PageElement,
  options: PageCardOptions,
): DrawItem[] {
  if (el.display === "note") return pageNoteItems(el, options);
  const w = Math.max(0, finite(el.width));
  const h = Math.max(0, finite(el.height));
  const colors = palette(options.theme);
  const items: DrawItem[] = [
    {
      kind: "path",
      ops: roundedRectOps(0, 0, w, h, Math.min(10, w / 2, h / 2)),
      fill: colors.card,
      stroke: colors.border,
      lineWidth: 1,
      shadow: { color: colors.shadow, blur: 8, offsetX: 0, offsetY: 2 },
    },
  ];
  const inner = Math.max(1, w - PAD * 2);
  const page = options.page;
  if (!page) {
    const bar = (x: number, y: number, width: number, height: number) =>
      items.push({
        kind: "path",
        ops: roundedRectOps(x, y, Math.max(1, width), height, height / 2),
        fill: colors.skeleton,
      });
    bar(PAD, PAD, ICON, ICON);
    bar(PAD + ICON + 10, PAD + 5, Math.max(1, inner - ICON - 10) * 0.7, 12);
    bar(PAD, PAD + ICON + 14, inner, 10);
    bar(PAD, PAD + ICON + 30, inner * 0.6, 10);
    return items;
  }

  const titleColor = page.unavailable ? colors.muted : colors.text;
  const icon = page.icon?.trim();
  if (icon) {
    items.push(
      textBlock(
        [icon],
        PAD,
        PAD,
        ICON,
        ICON * 0.82,
        `${ICON * 0.82}px ${FONT_STACKS.sans}`,
        colors.text,
        ICON,
      ),
    );
  } else {
    items.push(...pageGlyph(PAD, PAD, ICON, colors.muted));
  }

  const titleX = PAD + ICON + 10;
  const titleWidth = Math.max(1, w - titleX - PAD);
  const title = layoutText(
    page.title.replace(/\s+/g, " ").trim(),
    {
      fontSize: TITLE_SIZE,
      fontFamily: "sans",
      maxWidth: titleWidth,
      maxLines: 2,
      fontWeight: 600,
    },
    options.measure,
  );
  // One title line sits centred on the icon; two start at its top.
  const titleY =
    title.lines.length > 1 ? PAD : PAD + (ICON - title.lineHeightPx) / 2;
  items.push(
    textBlock(
      title.lines,
      titleX,
      titleY,
      titleWidth,
      TITLE_SIZE,
      title.font,
      titleColor,
      title.lineHeightPx,
      600,
    ),
  );

  const top = Math.max(PAD + ICON, titleY + title.height) + 8;
  const excerpt = page.excerpt.replace(/\s+/g, " ").trim();
  const lineHeight = EXCERPT_SIZE * 1.4;
  const room = Math.floor((h - PAD - top) / lineHeight);
  if (excerpt && room > 0) {
    const layout = layoutText(
      excerpt,
      {
        fontSize: EXCERPT_SIZE,
        fontFamily: "sans",
        maxWidth: inner,
        maxLines: Math.min(room, 6),
        lineHeight: 1.4,
      },
      options.measure,
    );
    items.push(
      textBlock(
        layout.lines,
        PAD,
        top,
        inner,
        EXCERPT_SIZE,
        layout.font,
        colors.muted,
        layout.lineHeightPx,
      ),
    );
  }
  return items;
}

/** A short signature of what a page card shows, for drawing caches. */
export function pageCardSignature(
  page: PageCardData | null | undefined,
): string {
  if (!page) return "page:none";
  return `page:${page.unavailable ? 1 : 0}:${page.icon ?? ""}:${page.title}:${page.excerpt}:${pageNoteSignature(page)}`;
}
