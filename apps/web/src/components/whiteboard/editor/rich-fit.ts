import {
  type BoardElement,
  type NoteElement,
  noteHeightFor,
  type RichBlock,
  richFromPlainText,
  richPlainText,
  richTextSize,
  type TextElement,
} from "@margaya/whiteboard";
import { measureText } from "./measure";

// Sizing for elements with formatted words: a note's height follows its
// words, free text fits them (or wraps at its width). The editor, resizing
// and the properties panel all size them here, with the canvas metrics.

export type RichElement = NoteElement | TextElement;

export function isRichEditable(
  element: BoardElement | undefined,
): element is RichElement {
  return element?.type === "note" || element?.type === "text";
}

/** The element's words as rich text (plain words become paragraphs). */
export function richOf(element: RichElement): RichBlock[] {
  if (element.rich) return element.rich;
  return element.text ? richFromPlainText(element.text) : [];
}

/** The element sized for `rich`: a note grows to its words, free text fits them. */
export function fitRich(element: RichElement, rich: RichBlock[]): RichElement {
  const text = richPlainText(rich).slice(0, 20_000);
  if (element.type === "note") {
    const next = { ...element, rich, text };
    return { ...next, height: noteHeightFor(next, measureText) };
  }
  const size = richTextSize(rich, {
    maxWidth: Math.max(1, element.width),
    fontSize: element.fontSize,
    fontFamily: element.fontFamily,
    measure: measureText,
    autoSize: element.autoSize,
  });
  return { ...element, rich, text, ...size };
}

/** A resized note or formatted text, refitted to its words. */
export function refitResized(element: BoardElement): BoardElement {
  if (element.type === "note") {
    return { ...element, height: noteHeightFor(element, measureText) };
  }
  if (element.type === "text" && element.rich && !element.autoSize) {
    return fitRich(element, element.rich);
  }
  return element;
}
