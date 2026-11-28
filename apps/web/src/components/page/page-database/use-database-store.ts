import {
  type DatabaseData,
  hasDatabase,
  normalizeDatabase,
  observeDatabase,
  readDatabase,
  updateDatabase,
} from "@margaya/editor-schema";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import type * as Y from "yjs";

/**
 * Transaction origin of database edits. The page's undo manager tracks it
 * (see the storage plugin), so Ctrl+Z steps back through database edits
 * along with the text.
 */
export const DATABASE_ORIGIN = "page-database";

/**
 * Origin of edits that only copy a change made elsewhere (a row page's new
 * title into its row). Undo doesn't track it: Ctrl+Z must not undo what
 * someone else, or another screen, did.
 */
export const DATABASE_SYNC_ORIGIN = "page-database-sync";

export type DatabaseChange = (data: DatabaseData) => DatabaseData;

type StoreInput = {
  editor: Editor;
  node: ProseMirrorNode;
  getPos: () => number | undefined;
  /** The page's Yjs document when editing live, else null. */
  doc: Y.Doc | null;
};

/**
 * A database block's data and a way to change it. With a live page the data
 * is the database in the page's Yjs document (and edits write only what
 * changed there); otherwise it is the node's `data` attribute, rewritten on
 * each edit (previews, the REST fallback, public pages).
 */
export function useDatabaseStore({ editor, node, getPos, doc }: StoreInput) {
  const id = String(node.attrs.id || "");
  const live = Boolean(doc && id && hasDatabase(doc, id));

  const cache = useRef<{ key: unknown; data: DatabaseData } | null>(null);
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!doc || !id) return () => {};
      return observeDatabase(doc, id, () => {
        cache.current = null;
        listener();
      });
    },
    [doc, id],
  );

  const attrData = node.attrs.data as unknown;
  const getSnapshot = useCallback((): DatabaseData => {
    const key = live ? doc : attrData;
    if (cache.current && cache.current.key === key) return cache.current.data;
    const data =
      (live && doc ? readDatabase(doc, id) : null) ??
      normalizeDatabase(attrData);
    cache.current = { key, data };
    return data;
  }, [live, doc, id, attrData]);

  const data = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const update = useCallback(
    (change: DatabaseChange, origin: string = DATABASE_ORIGIN) => {
      if (live && doc) {
        updateDatabase(doc, id, change, origin);
        return;
      }
      const pos = getPos();
      if (typeof pos !== "number") return;
      const current = editor.state.doc.nodeAt(pos);
      if (current?.type.name !== "pageDatabase") return;
      const next = change(normalizeDatabase(current.attrs.data));
      const tr = editor.state.tr.setNodeAttribute(pos, "data", next);
      if (origin === DATABASE_SYNC_ORIGIN) tr.setMeta("addToHistory", false);
      editor.view.dispatch(tr);
    },
    [live, doc, id, editor, getPos],
  );

  return useMemo(() => ({ data, update, live }), [data, update, live]);
}

/** Whether the editor is editable, following later changes. */
export function useEditorEditable(editor: Editor): boolean {
  const subscribe = useCallback(
    (listener: () => void) => {
      const dom = editor.view?.dom;
      if (!dom) return () => {};
      const observer = new MutationObserver(listener);
      observer.observe(dom, {
        attributes: true,
        attributeFilter: ["contenteditable"],
      });
      editor.on("transaction", listener);
      return () => {
        observer.disconnect();
        editor.off("transaction", listener);
      };
    },
    [editor],
  );
  const get = useCallback(() => editor.isEditable, [editor]);
  return useSyncExternalStore(subscribe, get, get);
}
