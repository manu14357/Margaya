import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

// Opening a page at a block: a page note on the canvas knows which
// top-level block of the page was clicked, and page mode scrolls there,
// puts the caret at its start and briefly marks it.

/** The document position where top-level block `index` starts, or null. */
export function blockStart(editor: Editor, index: number): number | null {
  const { doc } = editor.state;
  if (!Number.isInteger(index) || index < 0 || index >= doc.childCount) {
    return null;
  }
  let pos = 0;
  for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
  return pos;
}

/** The top-level block holding the caret, or null without an editor. */
export function caretBlock(editor: Editor | null): number | null {
  if (!editor || editor.isDestroyed) return null;
  return editor.state.selection.$from.index(0);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Scrolls to block `index` and marks it; false when there is no such block. */
export function jumpToBlock(editor: Editor, index: number): boolean {
  if (editor.isDestroyed) return false;
  const pos = blockStart(editor, index);
  if (pos === null) return false;
  const { state, view } = editor;
  const inside = Math.min(pos + 1, state.doc.content.size);
  view.dispatch(
    state.tr.setSelection(TextSelection.near(state.doc.resolve(inside))),
  );
  // The caret is only useful with focus: typing right after opening the
  // page (or a page note) at a block should land in that block.
  if (editor.isEditable) view.focus();
  const dom = view.nodeDOM(pos);
  if (dom instanceof HTMLElement) {
    const reduced = prefersReducedMotion();
    dom.scrollIntoView({
      block: "center",
      behavior: reduced ? "auto" : "smooth",
    });
    if (!reduced && typeof dom.animate === "function") {
      dom.animate(
        [
          {
            backgroundColor:
              "color-mix(in oklab, var(--primary) 16%, transparent)",
          },
          { backgroundColor: "transparent" },
        ],
        { duration: 1400, easing: "ease-out" },
      );
    }
  }
  if (editor.isEditable) view.focus();
  return true;
}
