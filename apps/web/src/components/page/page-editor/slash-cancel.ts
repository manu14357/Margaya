import type { Editor } from "@tiptap/core";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";

/**
 * A slash command that opens a picker or dialog leaves its "/query" in
 * the text until something is chosen. When the picker closes without a
 * choice, the query goes too (as when a command runs), unless the text at
 * that range has since changed. `refocus` puts the cursor back there.
 */
export function dropSlashQuery(
  editor: Editor | null | undefined,
  range: EditorRange,
  refocus: boolean,
): boolean {
  if (!editor || editor.isDestroyed) return false;
  const { doc } = editor.state;
  const { from, to } = range;
  const valid = from >= 0 && from < to && to <= doc.content.size;
  const typed = valid ? doc.textBetween(from, to) : "";
  const chain = refocus ? editor.chain().focus() : editor.chain();
  if (typed.startsWith("/")) {
    chain.deleteRange({ from, to });
  } else if (refocus) {
    chain.setTextSelection(Math.min(to, doc.content.size));
  }
  return chain.run() && typed.startsWith("/");
}
