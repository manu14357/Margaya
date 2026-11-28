import type { Editor, EditorEvents } from "@tiptap/core";

/**
 * Follows a document position through every change (local or remote) until
 * stopped, for content inserted after an async step such as creating a page.
 */
export function trackPosition(editor: Editor, start: number) {
  let pos = start;
  const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
    if (transaction.docChanged) pos = transaction.mapping.map(pos);
  };
  editor.on("transaction", onTransaction);
  return {
    get: () => Math.min(pos, editor.state.doc.content.size),
    stop: () => {
      editor.off("transaction", onTransaction);
    },
  };
}
