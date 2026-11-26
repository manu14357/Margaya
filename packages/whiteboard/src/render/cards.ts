// Display lists for notes (formatted text on a card), file cards and link
// cards. Like every builder they work in element-local units, so the canvas
// and SVG renderers draw them alike.

import type {
  AttachmentElement,
  BookmarkElement,
  NoteElement,
  NoteShadow,
  TextAlign,
} from "../elements.js";
import { isTransparentColor, themeColor } from "./color.js";
import { layoutRichText, shiftItems } from "./rich-text.js";
import type { DrawItem, PathItem, Shadow, TextItem } from "./shapes.js";
import { ellipseOps, roundedRectOps } from "./sketch.js";
import { FONT_STACKS, fontCss, layoutText, truncateText } from "./text.js";
import type { MeasureText, RenderTheme } from "./types.js";

type CardOptions = { theme: RenderTheme; measure: MeasureText };

/** Space between a note's edge and its words. */
export const NOTE_PADDING = 16;
const NOTE_FILL = "#ffffff";

const finite = (value: number, fallback = 0) =>
  Number.isFinite(value) ? value : fallback;
const clamp = (value: number, min: number, max: number) =>
  value < min ? min : value > max ? max : value;

function noteShadow(shadow: NoteShadow, dark: boolean): Shadow | null {
  const ink = (alpha: number) =>
    `rgba(0, 0, 0, ${dark ? Math.min(0.7, alpha * 2.5) : alpha})`;
  switch (shadow) {
    case "soft":
      return { color: ink(0.14), blur: 12, offsetX: 0, offsetY: 4 };
    case "float":
      return { color: ink(0.2), blur: 28, offsetX: 0, offsetY: 12 };
    case "paper":
      return { color: ink(0.22), blur: 2, offsetX: 0, offsetY: 1 };
    default:
      return null;
  }
}

/** How far a note's shadow reaches past its box. */
export function noteShadowReach(shadow: NoteShadow): number {
  const drop = noteShadow(shadow, false);
  return drop ? drop.blur + Math.abs(drop.offsetY) + 4 : 4;
}

/** The note's words laid out inside its padding. */
export function noteLayout(el: NoteElement, options: CardOptions) {
  return layoutRichText(el.rich, {
    maxWidth: Math.max(1, finite(el.width) - NOTE_PADDING * 2),
    fontSize: clamp(finite(el.fontSize, 16), 1, 512),
    fontFamily: el.fontFamily,
    align: el.textAlign,
    color: themeColor(el.strokeColor, options.theme),
    theme: options.theme,
    measure: options.measure,
  });
}

/** The height a note needs for its words (never less than one line). */
export function noteHeightFor(el: NoteElement, measure: MeasureText): number {
  const layout = noteLayout(el, { theme: "light", measure });
  const line = clamp(finite(el.fontSize, 16), 1, 512) * 1.4;
  return Math.ceil(Math.max(line, layout.height) + NOTE_PADDING * 2);
}

export function noteItems(el: NoteElement, options: CardOptions): DrawItem[] {
  const w = Math.max(0, finite(el.width));
  const h = Math.max(0, finite(el.height));
  const radius = clamp(finite(el.cornerRadius), 0, Math.min(w, h) / 2);
  const fill = themeColor(
    isTransparentColor(el.fillColor) ? NOTE_FILL : el.fillColor,
    options.theme,
    NOTE_FILL,
  );
  const dark = options.theme === "dark";
  const shadow = noteShadow(el.shadow, dark);
  const sw = clamp(finite(el.strokeWidth), 0, 64);
  const border =
    sw > 0 && !isTransparentColor(el.strokeColor)
      ? { stroke: themeColor(el.strokeColor, options.theme), lineWidth: sw }
      : // A hairline keeps a note visible on a board of its own colour.
        {
          stroke: dark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.1)",
          lineWidth: 1,
        };
  return [
    {
      kind: "path",
      ops: roundedRectOps(0, 0, w, h, radius),
      fill,
      ...border,
      ...(shadow ? { shadow } : {}),
    },
    ...shiftItems(noteLayout(el, options).items, NOTE_PADDING, NOTE_PADDING),
  ];
}

function cardPalette(theme: RenderTheme) {
  return theme === "dark"
    ? {
        card: "#1f2024",
        border: "#3a3b40",
        text: "#e9ecef",
        muted: "#9aa0a6",
        tile: "#2e3035",
      }
    : {
        card: "#ffffff",
        border: "#dee2e6",
        text: "#1e1e1e",
        muted: "#868e96",
        tile: "#f1f3f5",
      };
}

function cardBody(w: number, h: number, theme: RenderTheme): PathItem {
  const palette = cardPalette(theme);
  return {
    kind: "path",
    ops: roundedRectOps(0, 0, w, h, Math.min(10, w / 2, h / 2)),
    fill: palette.card,
    stroke: palette.border,
    lineWidth: 1,
    shadow: {
      color: theme === "dark" ? "rgba(0, 0, 0, 0.4)" : "rgba(0, 0, 0, 0.08)",
      blur: 8,
      offsetX: 0,
      offsetY: 2,
    },
  };
}

function line(
  text: string,
  x: number,
  y: number,
  width: number,
  size: number,
  color: string,
  options: { weight?: number; align?: TextAlign } = {},
): TextItem {
  return {
    kind: "text",
    lines: [text],
    x,
    y,
    width,
    align: options.align ?? "left",
    font: fontCss("sans", size, options.weight),
    fontFamily: FONT_STACKS.sans,
    fontSize: size,
    ...(options.weight ? { fontWeight: options.weight } : {}),
    lineHeight: size * 1.25,
    color,
  };
}

/** A short upper-case label for a file: its extension, else its type. */
export function fileBadge(name: string, mimeType: string): string {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && dot < name.length - 1 ? name.slice(dot + 1) : "";
  const raw =
    extension && extension.length <= 5 && /^[a-z0-9]+$/i.test(extension)
      ? extension
      : (mimeType.split("/")[1] ?? "").split(/[.+;-]/)[0] || "file";
  return raw.slice(0, 4).toUpperCase();
}

/** Bytes as a short size, e.g. `1.4 MB`. */
export function formatFileSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = size;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded =
    value >= 10 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}

export function attachmentItems(
  el: AttachmentElement,
  options: CardOptions,
): DrawItem[] {
  const w = Math.max(0, finite(el.width));
  const h = Math.max(0, finite(el.height));
  const palette = cardPalette(options.theme);
  const pad = 12;
  const items: DrawItem[] = [cardBody(w, h, options.theme)];
  const tile = clamp(Math.min(40, h - pad * 2), 8, 40);
  const tileY = (h - tile) / 2;
  items.push({
    kind: "path",
    ops: roundedRectOps(pad, tileY, tile, tile, tile * 0.2),
    fill: palette.tile,
  });
  const badge = fileBadge(el.name, el.mimeType);
  const badgeSize = clamp(tile * 0.28, 6, 11);
  items.push(
    line(
      badge,
      pad,
      tileY + (tile - badgeSize * 1.25) / 2,
      tile,
      badgeSize,
      palette.muted,
      { weight: 700, align: "center" },
    ),
  );
  const textX = pad + tile + 10;
  const textWidth = Math.max(1, w - textX - pad);
  if (!el.assetId) {
    // Still uploading: a bar where the details will be.
    items.push({
      kind: "path",
      ops: roundedRectOps(textX, h / 2 - 6, Math.min(140, textWidth), 12, 6),
      fill: palette.tile,
    });
    return items;
  }
  const name = truncateText(
    el.name.replace(/\s+/g, " ").trim() || badge,
    textWidth,
    fontCss("sans", 14, 600),
    options.measure,
  );
  const detail = [formatFileSize(el.size), badge].filter(Boolean).join(" · ");
  const top = h / 2 - (detail ? 19 : 9);
  items.push(
    line(name, textX, top, textWidth, 14, palette.text, { weight: 600 }),
  );
  if (detail) {
    items.push(
      line(
        truncateText(detail, textWidth, fontCss("sans", 12), options.measure),
        textX,
        top + 20,
        textWidth,
        12,
        palette.muted,
      ),
    );
  }
  return items;
}

/** The host of a web address without `www.`, or the address itself. */
export function linkHost(url: string): string {
  const match = /^https?:\/\/([^/?#:]+)/i.exec(url);
  return match?.[1] ? match[1].replace(/^www\./i, "") : url;
}

export function bookmarkItems(
  el: BookmarkElement,
  options: CardOptions,
): DrawItem[] {
  const w = Math.max(0, finite(el.width));
  const h = Math.max(0, finite(el.height));
  const palette = cardPalette(options.theme);
  const pad = 12;
  const inner = Math.max(1, w - pad * 2);
  const items: DrawItem[] = [cardBody(w, h, options.theme)];
  // A small globe: a circle with a meridian and an equator.
  const r = 6;
  const cx = pad + r;
  const cy = pad + r;
  const ink = { stroke: palette.muted, lineWidth: 1.25 };
  items.push({ kind: "path", ops: ellipseOps(cx, cy, r, r), ...ink });
  items.push({ kind: "path", ops: ellipseOps(cx, cy, r * 0.45, r), ...ink });
  items.push({
    kind: "path",
    ops: [
      ["M", cx - r, cy],
      ["L", cx + r, cy],
    ],
    ...ink,
  });
  const hostX = pad + r * 2 + 6;
  const hostWidth = Math.max(1, w - hostX - pad);
  items.push(
    line(
      truncateText(
        linkHost(el.url),
        hostWidth,
        fontCss("sans", 11),
        options.measure,
      ),
      hostX,
      cy - (11 * 1.25) / 2,
      hostWidth,
      11,
      palette.muted,
    ),
  );
  let y = pad + r * 2 + 8;
  const room = (size: number) => Math.floor((h - pad - y) / (size * 1.25));
  const paragraph = (
    text: string,
    size: number,
    maxLines: number,
    color: string,
    weight?: number,
  ) => {
    const layout = layoutText(
      text,
      {
        fontSize: size,
        fontFamily: "sans",
        maxWidth: inner,
        maxLines,
        ...(weight ? { fontWeight: weight } : {}),
      },
      options.measure,
    );
    items.push({
      kind: "text",
      lines: layout.lines,
      x: pad,
      y,
      width: inner,
      align: "left",
      font: layout.font,
      fontFamily: FONT_STACKS.sans,
      fontSize: size,
      ...(weight ? { fontWeight: weight } : {}),
      lineHeight: layout.lineHeightPx,
      color,
    });
    y += layout.height + 2;
  };
  const title = el.title.replace(/\s+/g, " ").trim() || el.url;
  const titleLines = Math.min(2, room(14));
  if (titleLines > 0) paragraph(title, 14, titleLines, palette.text, 600);
  const description = el.description.replace(/\s+/g, " ").trim();
  const descriptionLines = Math.min(3, room(12));
  if (description && descriptionLines > 0) {
    paragraph(description, 12, descriptionLines, palette.muted);
  }
  return items;
}
