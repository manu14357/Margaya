import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

/**
 * A click under the text: keep writing at the end of the page. When the page
 * ends in a paragraph the cursor goes to its end; when it ends in anything
 * else (an embed, a card, a database, a table, a list) an empty paragraph is
 * added after it first, since there is nowhere to type otherwise.
 *
 * Only on a click, never as a rule that keeps a trailing paragraph: with
 * several people on a page, each one's editor would add its own.
 */
export function continueWritingAtEnd(editor: Editor): boolean {
  if (editor.isDestroyed || !editor.isEditable) return false;
  const { state } = editor;
  const last = state.doc.lastChild;
  if (last?.type.name === "paragraph") {
    return editor.commands.focus("end");
  }
  const paragraph = state.schema.nodes.paragraph;
  if (!paragraph) return false;
  const end = state.doc.content.size;
  const tr = state.tr.insert(end, paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView();
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

/** Whether a click on the editor itself landed below its last block. */
export function isBelowLastBlock(editor: Editor, clientY: number): boolean {
  const { view } = editor;
  const lastDom = view.dom.lastElementChild;
  if (!(lastDom instanceof HTMLElement)) return false;
  return clientY > lastDom.getBoundingClientRect().bottom;
}
