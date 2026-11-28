import {
  createDatabase,
  type DatabaseData,
  type DatabaseViewType,
  databaseMarkdown,
  databasesMap,
  hasDatabase,
  newDatabaseId,
  PageDatabase as PageDatabaseNode,
  readDatabase,
  writeDatabase,
} from "@margaya/editor-schema";
import type { Editor } from "@tiptap/core";
import {
  Fragment,
  type Node as ProseMirrorNode,
  Slice,
} from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { ySyncPluginKey, yUndoPluginKey } from "@tiptap/y-tiptap";
import type { TFunction } from "i18next";
import type * as Y from "yjs";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";
import DatabaseBlockView from "./database-block";
import { DATABASE_ORIGIN } from "./use-database-store";

export type PageDatabaseOptions = {
  /** The page's live Yjs document, when collaborating. */
  getYDoc: () => Y.Doc | null;
  workspaceId: string;
  projectId: string;
  /** The page holding the block (row pages become its children). */
  pageId: string;
  /** Who is editing (rows record their author). */
  userId: string | null;
  /** A published copy: no people, no row pages. */
  publicView: boolean;
};

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Whether the changed part of the document holds a database block, so
 * typing elsewhere never walks the whole page.
 */
function touchesDatabase(before: ProseMirrorNode, after: ProseMirrorNode) {
  const start = before.content.findDiffStart(after.content);
  if (start === null || start === undefined) return false;
  const size = after.content.size;
  if (start >= size) return false;
  const end = before.content.findDiffEnd(after.content);
  const to = Math.min(size, Math.max(start + 1, end ? end.b : size));
  let found = false;
  after.nodesBetween(start, to, (node) => {
    if (found) return false;
    if (node.type.name === "pageDatabase") found = true;
    return !found;
  });
  return found;
}

/**
 * Keeps each database block's data in the page's Yjs document: a block that
 * arrives carrying data (inserted, pasted, from markdown) has it moved into
 * the document, and a second block with an id already used (a duplicate or
 * a paste into the same page) gets a copy under a new id.
 */
/** A change this person made (not a remote one or an undo step). */
function isLocalEdit(tr: Transaction) {
  if (!tr.docChanged || tr.getMeta("addToHistory") === false) return false;
  const sync = tr.getMeta(ySyncPluginKey) as
    | { isChangeOrigin?: boolean }
    | undefined;
  return !sync?.isChangeOrigin;
}

function databaseStoragePlugin(getYDoc: () => Y.Doc | null) {
  return new Plugin({
    key: new PluginKey("pageDatabaseStorage"),
    // Database edits join the page's undo history: the collaboration undo
    // manager (one per editor, this person's changes only) also tracks the
    // databases map, for edits made with the database origin.
    view(view) {
      const doc = getYDoc();
      const undo = yUndoPluginKey.getState(view.state)?.undoManager;
      if (doc && undo) {
        undo.addToScope(databasesMap(doc));
        undo.trackedOrigins.add(DATABASE_ORIGIN);
      }
      return {};
    },
    appendTransaction(transactions, oldState, state) {
      const doc = getYDoc();
      if (!doc || !transactions.some((tr) => tr.docChanged)) return null;
      if (!touchesDatabase(oldState.doc, state.doc)) return null;
      const seen = new Set<string>();
      const changes: { pos: number; id: string }[] = [];
      const writes: { id: string; data: DatabaseData }[] = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name !== "pageDatabase") return true;
        const id = String(node.attrs.id || "");
        const data = node.attrs.data as DatabaseData | null;
        if (!ID.test(id) || seen.has(id)) {
          const source = data ?? (ID.test(id) ? readDatabase(doc, id) : null);
          const nextId = newDatabaseId();
          if (source) writes.push({ id: nextId, data: source });
          changes.push({ pos, id: nextId });
          seen.add(nextId);
        } else {
          if (data) {
            if (!hasDatabase(doc, id)) writes.push({ id, data });
            changes.push({ pos, id });
          }
          seen.add(id);
        }
        return false;
      });
      if (changes.length === 0) return null;
      // A person's insert or paste is one undo step with its data (both
      // are captured together); a fix-up of a remote change is no one's.
      const local = transactions.some(isLocalEdit);
      doc.transact(
        () => {
          for (const write of writes) writeDatabase(doc, write.id, write.data);
        },
        local ? DATABASE_ORIGIN : null,
      );
      const tr = state.tr;
      for (const change of changes) {
        tr.setNodeMarkup(change.pos, undefined, {
          ...state.doc.nodeAt(change.pos)?.attrs,
          id: change.id,
          data: null,
        });
      }
      return local ? tr : tr.setMeta("addToHistory", false);
    },
    props: {
      // Copies carry the data, so a paste into another page brings it.
      transformCopied(slice) {
        const doc = getYDoc();
        if (!doc) return slice;
        const withData = (fragment: Fragment): Fragment => {
          const nodes: ProseMirrorNode[] = [];
          fragment.forEach((node) => {
            if (node.type.name === "pageDatabase" && !node.attrs.data) {
              const data = readDatabase(doc, String(node.attrs.id || ""));
              nodes.push(
                data ? node.type.create({ ...node.attrs, data }) : node,
              );
            } else if (node.isLeaf) {
              nodes.push(node);
            } else {
              nodes.push(node.copy(withData(node.content)));
            }
          });
          return Fragment.fromArray(nodes);
        };
        return new Slice(
          withData(slice.content),
          slice.openStart,
          slice.openEnd,
        );
      },
    },
  });
}

const DEFAULT_OPTIONS: PageDatabaseOptions = {
  getYDoc: () => null,
  workspaceId: "",
  projectId: "",
  pageId: "",
  userId: null,
  publicView: false,
};

/**
 * The schema's database block with the web view and live storage. A
 * factory rather than `configure`: the markdown writer calls
 * `renderMarkdown` without the extension's options, and in a live page it
 * needs the Yjs document the data is in.
 */
export function PageDatabaseBlock(input: Partial<PageDatabaseOptions> = {}) {
  const options: PageDatabaseOptions = { ...DEFAULT_OPTIONS, ...input };
  return PageDatabaseNode.extend<PageDatabaseOptions>({
    addOptions() {
      return options;
    },

    renderMarkdown(node: { attrs?: Record<string, unknown> }) {
      const attrs = node.attrs ?? {};
      if (attrs.data) return databaseMarkdown(attrs);
      const doc = options.getYDoc();
      const data = doc ? readDatabase(doc, String(attrs.id || "")) : null;
      return databaseMarkdown({ ...attrs, data });
    },

    addNodeView() {
      return ReactNodeViewRenderer(DatabaseBlockView, {
        // The block's own controls handle every event inside it.
        stopEvent: () => true,
      });
    },

    addProseMirrorPlugins() {
      return [databaseStoragePlugin(options.getYDoc)];
    },
  });
}

/** Inserts a new database with one view of `type` in place of `range`. */
export function insertDatabase(
  editor: Editor,
  range: EditorRange,
  type: DatabaseViewType,
  t: TFunction,
) {
  const userId =
    (
      editor.extensionManager.extensions.find((e) => e.name === "pageDatabase")
        ?.options as PageDatabaseOptions | undefined
    )?.userId ?? null;
  const view =
    type === "kanban"
      ? t("pages:database.views.kanban")
      : type === "calendar"
        ? t("pages:database.views.calendar")
        : t("pages:database.views.table");
  const data = createDatabase(
    type,
    {
      name: t("pages:database.defaults.name"),
      status: t("pages:database.defaults.status"),
      statusOptions: [
        t("pages:database.defaults.todo"),
        t("pages:database.defaults.inProgress"),
        t("pages:database.defaults.done"),
      ],
      date: t("pages:database.defaults.date"),
      view,
    },
    { createdBy: userId },
  );
  editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent([
      { type: "pageDatabase", attrs: { id: newDatabaseId(), data } },
      { type: "paragraph" },
    ])
    .run();
}
