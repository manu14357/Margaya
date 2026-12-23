import type { Rect } from "./hint-placement";

// Finding the controls hints point at (data-tip="<page>.<control>"), what
// of them can be seen, and what they are called on the screen.

/** Anchors found by the page's structure instead of a data-tip of their own. */
const SELECTORS: Record<string, string> = {
  "settings.heading":
    '[data-slot="settings-canvas"] h1, [data-slot="settings-canvas"] h2',
};

/** The first visible element with this data-tip, if any. */
export function findAnchor(anchor: string): HTMLElement | null {
  const selector = SELECTORS[anchor] ?? `[data-tip="${anchor}"]`;
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (element.closest("[inert],[aria-hidden='true'],.sr-only")) continue;
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return element;
  }
  return null;
}

/** The ancestors that cut an element off when it scrolls out of them. */
export function clipParents(element: HTMLElement): HTMLElement[] {
  const parents: HTMLElement[] = [];
  for (
    let node = element.parentElement;
    node && node !== document.body;
    node = node.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (overflowX !== "visible" || overflowY !== "visible") parents.push(node);
  }
  return parents;
}

/** What can be seen of an element now, or null when it is scrolled away. */
export function shownRect(
  element: HTMLElement,
  clips: readonly HTMLElement[],
): Rect | null {
  const box = element.getBoundingClientRect();
  let { left, top } = box;
  let right = box.left + box.width;
  let bottom = box.top + box.height;
  for (const clip of clips) {
    const edge = clip.getBoundingClientRect();
    left = Math.max(left, edge.left);
    top = Math.max(top, edge.top);
    right = Math.min(right, edge.right);
    bottom = Math.min(bottom, edge.bottom);
  }
  left = Math.max(left, 0);
  top = Math.max(top, 0);
  right = Math.min(right, window.innerWidth);
  bottom = Math.min(bottom, window.innerHeight);
  const width = right - left;
  const height = bottom - top;
  // A sliver at a scroller's edge is not worth a marker.
  if (width < 8 || height < Math.min(8, box.height)) return null;
  return { left, top, width, height };
}

/**
 * Scrolls a control into view inside the panes that really scroll. Unlike
 * `scrollIntoView`, it never moves a pane that hides its overflow, which
 * would shift the whole shell.
 */
export function revealAnchor(element: HTMLElement, smooth: boolean) {
  const room = 16;
  for (const pane of clipParents(element)) {
    const { overflowX, overflowY } = getComputedStyle(pane);
    const box = element.getBoundingClientRect();
    const edge = pane.getBoundingClientRect();
    const move = (
      start: number,
      end: number,
      from: number,
      to: number,
      scrolls: boolean,
    ) => {
      if (!scrolls) return 0;
      if (start < from) return start - from - room;
      if (end > to) return Math.min(end - to + room, start - from - room);
      return 0;
    };
    const top = move(
      box.top,
      box.bottom,
      edge.top,
      edge.bottom,
      /auto|scroll/.test(overflowY) && pane.scrollHeight > pane.clientHeight,
    );
    const left = move(
      box.left,
      box.right,
      edge.left,
      edge.right,
      /auto|scroll/.test(overflowX) && pane.scrollWidth > pane.clientWidth,
    );
    if (top !== 0 || left !== 0) {
      pane.scrollBy({ top, left, behavior: smooth ? "smooth" : "auto" });
    }
  }
}

const clean = (text: string | null | undefined) =>
  (text ?? "")
    .replace(/\u00ad/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** What the control is called on the screen, in the reader's language. */
export function anchorLabel(element: HTMLElement): string {
  const control = element.matches("button, a, [role='tab']")
    ? element
    : element.querySelector<HTMLElement>("button, a, [role='tab']");
  const named =
    element.getAttribute("aria-label") ?? control?.getAttribute("aria-label");
  if (named) return clean(named);
  // A tab's own words, without the count after them.
  const words = [...(control ?? element).childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .map((node) => node.textContent)
    .join("");
  return clean(words) || clean((control ?? element).textContent).slice(0, 60);
}
