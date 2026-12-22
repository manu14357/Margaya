import type { LabelElement } from "@/fetchers/printing/printing";

// The label designer's arithmetic, in millimetres: snapping to the grid and
// to the edges and centres of the label and the other elements, keeping
// elements on the label, and filling placeholders the way the API does
// (apps/api/src/printing/label-fields.ts).

export const GRID_MM = 1;
/** How close (mm) an edge must come to another to snap to it. */
export const SNAP_MM = 1.5;
export const MIN_SIZE_MM = 2;
export const MAX_ELEMENTS = 60;

type Box = Pick<LabelElement, "x" | "y" | "w" | "h">;

export const round = (value: number) => Math.round(value * 10) / 10;

export function snapToGrid(value: number, grid = GRID_MM) {
  return round(Math.round(value / grid) * grid);
}

/** The lines (mm) an element's edges and centre may snap to. */
export function guides(
  label: { widthMm: number; heightMm: number },
  others: readonly Box[],
) {
  const xs = [0, label.widthMm / 2, label.widthMm];
  const ys = [0, label.heightMm / 2, label.heightMm];
  for (const box of others) {
    xs.push(box.x, box.x + box.w / 2, box.x + box.w);
    ys.push(box.y, box.y + box.h / 2, box.y + box.h);
  }
  return { xs, ys };
}

/**
 * The offset that puts the nearest of `edges` on a guide, or null when none
 * is within SNAP_MM.
 */
export function nearestSnap(
  edges: readonly number[],
  lines: readonly number[],
): { offset: number; line: number } | null {
  let best: { offset: number; line: number } | null = null;
  for (const edge of edges) {
    for (const line of lines) {
      const offset = line - edge;
      if (
        Math.abs(offset) <= SNAP_MM &&
        (!best || Math.abs(offset) < Math.abs(best.offset))
      ) {
        best = { offset, line };
      }
    }
  }
  return best;
}

export function clampBox(
  box: Box,
  label: { widthMm: number; heightMm: number },
): Box {
  const w = Math.min(Math.max(box.w, MIN_SIZE_MM / 4), label.widthMm);
  const h = Math.min(Math.max(box.h, 0.1), label.heightMm);
  return {
    x: round(Math.min(Math.max(box.x, 0), label.widthMm - w)),
    y: round(Math.min(Math.max(box.y, 0), label.heightMm - h)),
    w: round(w),
    h: round(h),
  };
}

/**
 * Where a dragged element lands: snapped to a guide when an edge or its
 * centre comes near one, else to the grid; kept on the label. Returns the
 * guides it snapped to, for the designer to draw.
 */
export function moveBox(
  box: Box,
  dx: number,
  dy: number,
  label: { widthMm: number; heightMm: number },
  others: readonly Box[],
  snap = true,
): { box: Box; guideX: number | null; guideY: number | null } {
  let x = box.x + dx;
  let y = box.y + dy;
  let guideX: number | null = null;
  let guideY: number | null = null;
  if (snap) {
    const lines = guides(label, others);
    const sx = nearestSnap([x, x + box.w / 2, x + box.w], lines.xs);
    const sy = nearestSnap([y, y + box.h / 2, y + box.h], lines.ys);
    if (sx) {
      x += sx.offset;
      guideX = sx.line;
    } else {
      x = snapToGrid(x);
    }
    if (sy) {
      y += sy.offset;
      guideY = sy.line;
    } else {
      y = snapToGrid(y);
    }
  }
  return { box: clampBox({ ...box, x, y }, label), guideX, guideY };
}

/** The element resized from its bottom-right corner. */
export function resizeBox(
  box: Box,
  dw: number,
  dh: number,
  label: { widthMm: number; heightMm: number },
  snap = true,
  minHeight = MIN_SIZE_MM,
): Box {
  let w = Math.max(box.w + dw, MIN_SIZE_MM);
  let h = Math.max(box.h + dh, minHeight);
  if (snap) {
    w = Math.max(snapToGrid(box.x + w) - box.x, MIN_SIZE_MM);
    h = Math.max(snapToGrid(box.y + h) - box.y, minHeight);
  }
  return clampBox(
    {
      ...box,
      w: Math.min(w, label.widthMm - box.x),
      h: Math.min(h, label.heightMm - box.y),
    },
    label,
  );
}

export function fillPlaceholders(
  text: string,
  data: Record<string, string>,
): string {
  return text.replace(
    /\{([a-z][a-z0-9_]*)\}/g,
    (_, name: string) => data[name] ?? "",
  );
}

/** What an element shows: its field's value or its text with fields filled. */
export function elementValue(
  element: LabelElement,
  data: Record<string, string>,
): string {
  if (element.type === "field") return data[element.field ?? ""] ?? "";
  if (element.field) return data[element.field] ?? "";
  return fillPlaceholders(element.text ?? "", data);
}

let counter = 0;
/** A short id unique within a design. */
export function newElementId(existing: readonly LabelElement[]) {
  const ids = new Set(existing.map((element) => element.id));
  let id = "";
  do {
    counter += 1;
    id = `e${Date.now().toString(36).slice(-4)}${counter}`;
  } while (ids.has(id));
  return id;
}

/** A new element of `type`, placed near the top left, inside the label. */
export function newElement(
  type: LabelElement["type"],
  label: { widthMm: number; heightMm: number },
  existing: readonly LabelElement[],
  keyField: string,
): LabelElement {
  const id = newElementId(existing);
  const base = { id, type, x: 4, y: 4 };
  const sized = (w: number, h: number) => clampBox({ x: 4, y: 4, w, h }, label);
  switch (type) {
    case "text":
      return { ...base, ...sized(40, 6), text: "", size: 9 };
    case "field":
      return { ...base, ...sized(40, 6), field: keyField, size: 10 };
    case "barcode":
      return { ...base, ...sized(60, 14), field: keyField };
    case "qr":
      return { ...base, ...sized(20, 20), field: keyField };
    case "datamatrix":
      return { ...base, ...sized(16, 16), field: keyField };
    case "line":
      return { ...base, ...sized(40, 0.4), thickness: 0.4 };
    case "box":
      return { ...base, ...sized(30, 15), thickness: 0.3 };
  }
}
