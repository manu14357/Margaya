import type { Editor } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import * as Y from "yjs";
import { topBlockAt } from "@/components/editor/block-commands";
import type { CommentThread, NewThreadAnchor } from "@/types/comment-thread";

// Page comment anchors: Yjs relative positions into the page's document,
// stored with the thread (not written into the document), so they follow
// the text through everyone's edits and work on locked pages too. A thread
// whose text was deleted keeps its quote and shows as detached.

const QUOTE_LENGTH = 500;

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

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function encode(binding: Binding, pos: number): string {
  return toBase64(
    Y.encodeRelativePosition(
      absolutePositionToRelativePosition(pos, binding.type, binding.mapping),
    ),
  );
}

function decode(binding: Binding, value: string | undefined): number | null {
  if (!value) return null;
  try {
    return relativePositionToAbsolutePosition(
      binding.doc,
      binding.type,
      Y.decodeRelativePosition(fromBase64(value)),
      binding.mapping,
    );
  } catch {
    return null;
  }
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > QUOTE_LENGTH ? flat.slice(0, QUOTE_LENGTH) : flat;
}

/**
 * The anchor for the current text selection: a text range when the editor
 * is live, else a page-level anchor that still keeps the quote. Null for an
 * empty selection.
 */
export function selectionAnchor(editor: Editor): NewThreadAnchor | null {
  const { state } = editor;
  const { from, to, empty } = state.selection;
  if (empty) return null;
  const quote = clip(state.doc.textBetween(from, to, " ", " "));
  const binding = bindingOf(state);
  if (!binding) return { kind: "page", quote: quote || undefined };
  return {
    kind: "text",
    start: encode(binding, from),
    end: encode(binding, to),
    quote: quote || undefined,
  };
}

/** The anchor for the top-level block at `pos`. */
export function blockAnchor(
  editor: Editor,
  pos: number,
): NewThreadAnchor | null {
  const { state } = editor;
  const block = topBlockAt(state.doc, pos);
  if (!block) return null;
  const quote = clip(block.node.textContent) || undefined;
  const binding = bindingOf(state);
  if (!binding) return { kind: "page", quote };
  const inside =
    block.node.isLeaf || block.node.isAtom ? block.pos : block.pos + 1;
  return { kind: "block", start: encode(binding, inside), quote };
}

export type ResolvedAnchor = { from: number; to: number; block: boolean };

/** Where a thread's anchor is in the document now, or null (gone, page-level). */
export function resolveThreadAnchor(
  state: EditorState,
  thread: Pick<CommentThread, "anchorKind" | "anchor">,
): ResolvedAnchor | null {
  if (thread.anchorKind !== "text" && thread.anchorKind !== "block") {
    return null;
  }
  const binding = bindingOf(state);
  if (!binding || !thread.anchor) return null;
  const size = state.doc.content.size;
  const start = decode(binding, thread.anchor.start);
  if (start === null || start < 0 || start > size) return null;
  if (thread.anchorKind === "block") {
    const block = topBlockAt(state.doc, start);
    if (!block) return null;
    return {
      from: block.pos,
      to: block.pos + block.node.nodeSize,
      block: true,
    };
  }
  const end = decode(binding, thread.anchor.end);
  if (end === null || end > size || end <= start) return null;
  return { from: start, to: end, block: false };
}
