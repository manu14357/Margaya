import type { PageNoteTarget } from "@/components/whiteboard/editor/types";

// Where a page note's in-place editor sits on the canvas.

const GUTTER = 8;
const MIN_WIDTH = 360;

/** Where the editor sits: over the note, kept inside the canvas. */
export function editorBox(
  rect: PageNoteTarget["rect"],
  bounds: { width: number; height: number },
): { left: number; top: number; width: number; maxHeight: number } {
  const width = Math.min(
    Math.max(rect.width, MIN_WIDTH),
    Math.max(MIN_WIDTH, bounds.width - GUTTER * 2),
  );
  const left = Math.min(
    Math.max(rect.x, GUTTER),
    Math.max(GUTTER, bounds.width - width - GUTTER),
  );
  const top = Math.min(
    Math.max(rect.y, GUTTER),
    Math.max(GUTTER, bounds.height * 0.5),
  );
  const maxHeight = Math.max(
    200,
    Math.min(Math.max(rect.height, 320), bounds.height - top - GUTTER),
  );
  return { left, top, width, maxHeight };
}
