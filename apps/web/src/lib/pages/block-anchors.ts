import type { Editor } from "@tiptap/core";
import { type EditorState, Selection } from "@tiptap/pm/state";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { topBlockAt } from "@/components/editor/block-commands";

// Links to one block of a page: `…/pages/{pageId}#block-{id}`. The anchor is
// a Yjs relative position stored in the page's Yjs document (map
// `blockAnchors`), next to the content rather than in it, so the page's
// content and markdown never change for a link, and the anchor follows its
// block through everyone's edits. A link whose block is gone opens at the
// nearest block, or at the top of the page.

export const BLOCK_ANCHOR_MAP = "blockAnchors";
const HASH_PREFIX = "block-";
const ID = /^[a-z0-9]{6,16}$/;
/** The map is kept to at most this many anchors. */
const MAX_ANCHORS = 500;

/** The anchor id in a location hash (`#block-abc123`), or null. */
export function blockIdFromHash(hash: string): string | null {
  const value = hash.replace(/^#/, "");
  if (!value.startsWith(HASH_PREFIX)) return null;
  const id = value.slice(HASH_PREFIX.length);
  return ID.test(id) ? id : null;
}

export function blockHash(id: string): string {
  return `#${HASH_PREFIX}${id}`;
}

function newAnchorId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => (byte % 36).toString(36)).join("");
}

type Binding = {
  doc: Y.Doc;
  type: Y.XmlFragment;
  mapping: Parameters<typeof relativePositionToAbsolutePosition>[3];
};

function bindingOf(state: EditorState): Binding | null {
  const sync = ySyncPluginKey.getState(state) as
    | {
        doc?: Y.Doc;
        type?: Y.XmlFragment;
        binding?: { mapping: Binding["mapping"] } | null;
      }
    | undefined;
  if (!sync?.doc || !sync.type || !sync.binding) return null;
  return { doc: sync.doc, type: sync.type, mapping: sync.binding.mapping };
}

/** Inside the block when it holds content, else just before it. */
function anchorPos(state: EditorState, pos: number): number | null {
  const block = topBlockAt(state.doc, pos);
  if (!block) return null;
  return block.node.isLeaf || block.node.isAtom ? block.pos : block.pos + 1;
}

/** The top-level block a stored anchor points at, or null. */
export function resolveBlockAnchor(
  state: EditorState,
  id: string,
): number | null {
  const binding = bindingOf(state);
  if (!binding) return null;
  const stored = binding.doc.getMap<Uint8Array>(BLOCK_ANCHOR_MAP).get(id);
  if (!(stored instanceof Uint8Array)) return null;
  try {
    const absolute = relativePositionToAbsolutePosition(
      binding.doc,
      binding.type,
      Y.decodeRelativePosition(stored),
      binding.mapping,
    );
    if (absolute === null) return null;
    return topBlockAt(state.doc, absolute)?.pos ?? null;
  } catch {
    return null;
  }
}

/**
 * The anchor id of the top-level block at `pos`: an existing one when the
 * block has one, else a new one. Null outside a live (Yjs) editor.
 */
export function ensureBlockAnchor(editor: Editor, pos: number): string | null {
  const { state } = editor;
  const binding = bindingOf(state);
  const target = anchorPos(state, pos);
  const block = topBlockAt(state.doc, pos);
  if (!binding || target === null || !block) return null;
  const anchors = binding.doc.getMap<Uint8Array>(BLOCK_ANCHOR_MAP);
  for (const id of anchors.keys()) {
    if (resolveBlockAnchor(state, id) === block.pos) return id;
  }
  const id = newAnchorId();
  const relative = absolutePositionToRelativePosition(
    target,
    binding.type,
    binding.mapping,
  );
  binding.doc.transact(() => {
    anchors.set(id, Y.encodeRelativePosition(relative));
    // Keeps the map bounded on a page whose blocks were linked a lot.
    const excess = anchors.size - MAX_ANCHORS;
    if (excess > 0) {
      for (const old of [...anchors.keys()].slice(0, excess)) {
        anchors.delete(old);
      }
    }
  }, "margaya-block-anchor");
  return id;
}

const FLASH_CLASS = "margaya-block-flash";

/** Scrolls the anchored block into view and flashes it; false when unknown. */
export function revealBlockAnchor(editor: Editor, id: string): boolean {
  if (editor.isDestroyed) return false;
  const pos = resolveBlockAnchor(editor.state, id);
  if (pos === null) return false;
  const dom = editor.view.nodeDOM(pos);
  if (!(dom instanceof HTMLElement)) return false;
  const reduceMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  dom.scrollIntoView({
    block: "center",
    behavior: reduceMotion ? "auto" : "smooth",
  });
  dom.classList.add(FLASH_CLASS);
  window.setTimeout(() => dom.classList.remove(FLASH_CLASS), 2_000);
  // The selection moves to the block too (without focusing the editor), so
  // the toolbar shows that block's style and acts on it, not the first one.
  if (!editor.isFocused) {
    const target = Selection.near(editor.state.doc.resolve(pos + 1));
    editor.view.dispatch(
      editor.state.tr.setSelection(target).setMeta("addToHistory", false),
    );
  }
  return true;
}
