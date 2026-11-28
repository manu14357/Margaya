import { newDatabaseId } from "@margaya/editor-schema";
import type { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import { topBlockAt } from "@/components/editor/block-commands";
import {
  canTurnIntoDatabase,
  databaseFromBlock,
} from "@/lib/page-database/convert";

// Kept apart from the database extension so the shared block menu can offer
// it without loading the database views.

/** Whether the top-level block at `pos` can turn into a database here. */
export function canTurnBlockIntoDatabase(editor: Editor, pos: number) {
  if (!editor.schema.nodes.pageDatabase || !editor.isEditable) return false;
  const block = topBlockAt(editor.state.doc, pos);
  return Boolean(block && canTurnIntoDatabase(block.node));
}

/**
 * Turns the list or table at `pos` into a database with its content, in
 * one step (Ctrl+Z turns it back).
 */
export function turnBlockIntoDatabase(
  editor: Editor,
  pos: number,
  t: TFunction,
): boolean {
  if (!canTurnBlockIntoDatabase(editor, pos)) return false;
  const block = topBlockAt(editor.state.doc, pos);
  if (!block) return false;
  const data = databaseFromBlock(block.node, {
    name: t("pages:database.defaults.name"),
    done: t("pages:database.defaults.done"),
    column: (index) => t("pages:database.defaults.column", { index }),
  });
  const type = editor.schema.nodes.pageDatabase;
  if (!data || !type) return false;
  const node = type.create({ id: newDatabaseId(), data });
  const tr = editor.state.tr.replaceWith(
    block.pos,
    block.pos + block.node.nodeSize,
    node,
  );
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}
