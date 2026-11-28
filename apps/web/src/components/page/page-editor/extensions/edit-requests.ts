import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

// Asks the node view at a position to open its in-place editor: after a
// slash command inserts an empty equation, or on Enter over a selected one.
// Only the asking editor's views listen, so a collaborator who receives the
// new node never has an editor (or focus) opened on their screen.

type Listener = (pos: number) => boolean;

const listeners = new WeakMap<Editor, Set<Listener>>();
const pending = new WeakMap<Editor, number>();

export function requestNodeEdit(editor: Editor, pos: number) {
  for (const listener of listeners.get(editor) ?? []) {
    if (listener(pos)) return;
  }
  // Not mounted yet: the view takes it when it mounts.
  pending.set(editor, pos);
}

/** True once, for the view at `pos`, when an edit was asked before it mounted. */
export function takePendingEdit(editor: Editor, pos: number | undefined) {
  if (pos === undefined || pending.get(editor) !== pos) return false;
  pending.delete(editor);
  return true;
}

export function onNodeEditRequest(editor: Editor, listener: Listener) {
  let set = listeners.get(editor);
  if (!set) {
    set = new Set();
    listeners.set(editor, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

/** The position of the nearest node of `type` matching `test` around `pos`. */
export function nodeNear(
  doc: ProseMirrorNode,
  type: string,
  pos: number,
  test: (node: ProseMirrorNode) => boolean = () => true,
): number | null {
  let best: number | null = null;
  const from = Math.max(0, pos - 400);
  const to = Math.min(doc.content.size, pos + 50);
  doc.nodesBetween(from, to, (node, nodePos) => {
    if (node.type.name !== type || !test(node)) return;
    if (best === null || Math.abs(nodePos - pos) < Math.abs(best - pos)) {
      best = nodePos;
    }
  });
  return best;
}
