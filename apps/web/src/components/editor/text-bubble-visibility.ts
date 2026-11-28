import { type EditorState, NodeSelection } from "@tiptap/pm/state";

/**
 * Whether the text bubble (style, color, link, marks) has anything to act
 * on: a range holding text. A selected card, embed, equation, database or
 * other node, or a range of such nodes only, gets no bubble; their own
 * controls handle them.
 */
export function hasFormattableSelection(
  state: EditorState,
  from: number,
  to: number,
): boolean {
  if (from === to) return false;
  const { selection } = state;
  if (selection instanceof NodeSelection && !selection.node.isTextblock) {
    return false;
  }
  let hasText = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (hasText) return false;
    if (node.isText && node.text?.trim()) hasText = true;
    return !hasText;
  });
  return hasText;
}
