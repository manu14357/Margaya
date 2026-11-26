import type { BoardElement } from "./elements.js";
import { mindMapText } from "./mindmap.js";
import { sortByOrder } from "./order.js";

export const MAX_BOARD_TEXT_LENGTH = 100_000;

function textOf(element: BoardElement): string {
  switch (element.type) {
    case "frame":
      return element.name;
    case "attachment":
      return element.name;
    case "bookmark":
      return element.title || element.url;
    case "mindmap":
      return mindMapText(element.nodes);
    case "draw":
    case "image":
    case "task":
    case "page":
      return "";
    default:
      return element.text;
  }
}

/**
 * All readable text on a board (text, stickies, shape and line labels, frame
 * names), bottom to top, one entry per line. Used for search and previews.
 */
export function extractBoardText(elements: readonly BoardElement[]): string {
  const parts: string[] = [];
  let length = 0;
  for (const element of sortByOrder(elements)) {
    if (element.deleted) continue;
    const text = textOf(element).trim();
    if (!text) continue;
    parts.push(text);
    length += text.length + 1;
    if (length > MAX_BOARD_TEXT_LENGTH) break;
  }
  return parts.join("\n").slice(0, MAX_BOARD_TEXT_LENGTH);
}

/** Ids of the tasks that have a live card on the board, each once. */
export function taskIdsOf(elements: readonly BoardElement[]): string[] {
  const ids = new Set<string>();
  for (const element of sortByOrder(elements)) {
    if (element.type === "task" && !element.deleted && element.taskId) {
      ids.add(element.taskId);
    }
  }
  return [...ids];
}

/** Ids of the pages that have a card on the board, each once. */
export function pageIdsOf(elements: readonly BoardElement[]): string[] {
  const ids = new Set<string>();
  for (const element of sortByOrder(elements)) {
    if (element.type === "page" && !element.deleted && element.pageId) {
      ids.add(element.pageId);
    }
  }
  return [...ids];
}

/**
 * A frame and what it holds, for showing one frame alone (a frame embedded
 * in a page). Empty when the frame is missing or deleted.
 */
export function elementsOfFrame(
  elements: readonly BoardElement[],
  frameId: string,
): BoardElement[] {
  const frame = elements.find(
    (element) =>
      element.id === frameId && element.type === "frame" && !element.deleted,
  );
  if (!frame) return [];
  return elements.filter(
    (element) =>
      !element.deleted &&
      (element.id === frameId || element.frameId === frameId),
  );
}
