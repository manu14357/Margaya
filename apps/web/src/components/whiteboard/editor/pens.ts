import type { PenStyle } from "@margaya/whiteboard";
import type { ItemStyle } from "./store";

// The pens: each style keeps its own ink (colour and width) in the editor
// style, so a highlighter stays yellow while the pen stays black. Pure, so
// the toolbar, the panel, new strokes and the tests agree.

export type Ink = { color: string; width: number };

const INK_KEYS: Record<
  PenStyle,
  {
    color: "penColor" | "markerColor" | "highlighterColor";
    width: "penWidth" | "markerWidth" | "highlighterWidth";
  }
> = {
  pen: { color: "penColor", width: "penWidth" },
  marker: { color: "markerColor", width: "markerWidth" },
  highlighter: { color: "highlighterColor", width: "highlighterWidth" },
};

/** The ink the next stroke of `penStyle` gets. */
export function inkOf(style: ItemStyle, penStyle: PenStyle): Ink {
  const keys = INK_KEYS[penStyle];
  return { color: style[keys.color], width: style[keys.width] };
}

/** The style change that gives `penStyle` a new colour or width. */
export function inkPatch(
  penStyle: PenStyle,
  ink: Partial<Ink>,
): Partial<ItemStyle> {
  const keys = INK_KEYS[penStyle];
  const patch: Partial<ItemStyle> = {};
  if (ink.color !== undefined) patch[keys.color] = ink.color;
  if (ink.width !== undefined) patch[keys.width] = ink.width;
  return patch;
}

/**
 * Width presets in stroke units. The renderer widens markers and highlighters
 * (see `penSize`), so the same presets give each pen its own range.
 */
export const PEN_WIDTHS = [
  { value: 1, labelKey: "whiteboardEditor:panel.thin", icon: 1 },
  { value: 2, labelKey: "whiteboardEditor:panel.medium", icon: 2 },
  { value: 4, labelKey: "whiteboardEditor:panel.bold", icon: 3.5 },
  { value: 8, labelKey: "whiteboardEditor:panel.extraBold", icon: 5 },
] as const;

/** Static label keys, one per pen. */
export const PEN_LABEL_KEYS: Record<PenStyle, string> = {
  pen: "whiteboardEditor:pens.pen",
  marker: "whiteboardEditor:pens.marker",
  highlighter: "whiteboardEditor:pens.highlighter",
};
