import { type RefObject, useLayoutEffect } from "react";

const MARGIN = 8;

type Box = { top: number; bottom: number };

/**
 * Where a popup opened under the caret should go so it stays on screen:
 * the vertical shift to apply (0 keeps it below) and the most height it
 * may take. It moves above the caret only when that side has more room.
 */
export function fitBelowCaret(
  popup: Box,
  caret: Box,
  viewportHeight: number,
): { shift: number; maxHeight: number } {
  const height = popup.bottom - popup.top;
  const below = viewportHeight - MARGIN - popup.top;
  const above = caret.top - MARGIN * 2;
  if (height <= below || below >= above) {
    return { shift: 0, maxHeight: Math.max(below, 0) };
  }
  const placed = Math.min(height, above);
  return {
    shift: caret.top - MARGIN - placed - popup.top,
    maxHeight: above,
  };
}

/** The caret's box from the DOM selection, when there is one. */
function caretBox(): Box | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) return null;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  if (rect.top === 0 && rect.bottom === 0) return null;
  return { top: rect.top, bottom: rect.bottom };
}

/**
 * Keeps a popup that is placed under the caret inside the viewport: it
 * flips above the caret near the bottom of the screen and never grows
 * past the room it has (then it scrolls). Re-measured when `layoutKey`
 * (anything describing its position and contents) changes.
 */
export function useFitBelowCaret(
  ref: RefObject<HTMLElement | null>,
  layoutKey: string,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: layoutKey is the trigger
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.translate = "";
    element.style.maxHeight = "";
    element.style.overflowY = "";
    const caret = caretBox();
    if (!caret) return;
    const rect = element.getBoundingClientRect();
    const { shift, maxHeight } = fitBelowCaret(
      { top: rect.top, bottom: rect.bottom },
      caret,
      window.innerHeight,
    );
    if (shift !== 0) element.style.translate = `0 ${Math.round(shift)}px`;
    if (maxHeight < rect.height) {
      element.style.maxHeight = `${maxHeight}px`;
      element.style.overflowY = "auto";
    }
  }, [ref, layoutKey]);
}
