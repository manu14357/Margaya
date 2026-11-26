import type { JSONContent } from "@tiptap/core";
import type * as Y from "yjs";
import {
  type DatabaseData,
  newDatabaseId,
  normalizeDatabase,
} from "./model.js";
import { readDatabase, writeDatabase } from "./yjs.js";

// Moves database data between a document's JSON (where `pageDatabase`
// nodes carry it in their `data` attribute) and a page's Yjs document
// (where it lives next to the body, keyed by the node's `id`).

const ID = /^[A-Za-z0-9_-]{1,64}$/;

function mapNodes(
  node: JSONContent,
  visit: (node: JSONContent) => JSONContent,
): JSONContent {
  const next = node.type === "pageDatabase" ? visit(node) : node;
  if (!Array.isArray(next.content)) return next;
  return {
    ...next,
    content: next.content.map((child) => mapNodes(child, visit)),
  };
}

/** The document with each database node's data read from `doc`. */
export function withDatabaseData(json: JSONContent, doc: Y.Doc): JSONContent {
  return mapNodes(json, (node) => {
    const id = typeof node.attrs?.id === "string" ? node.attrs.id : "";
    if (!id) return node;
    const data = readDatabase(doc, id);
    if (!data) return node;
    return { ...node, attrs: { ...node.attrs, data } };
  });
}

export type ExtractedDatabases = {
  /** The document with every database node's data attribute emptied. */
  json: JSONContent;
  /** Data to store, by id (the first node of an id wins). */
  databases: Map<string, DatabaseData>;
};

/**
 * Splits database data out of a document: nodes keep only their id (one is
 * made for a node without), and the data is returned to be stored.
 */
export function extractDatabaseData(json: JSONContent): ExtractedDatabases {
  const databases = new Map<string, DatabaseData>();
  const mapped = mapNodes(json, (node) => {
    const attrs = node.attrs ?? {};
    let id = typeof attrs.id === "string" && ID.test(attrs.id) ? attrs.id : "";
    if (!id && attrs.data) id = newDatabaseId();
    if (attrs.data && !databases.has(id)) {
      databases.set(id, normalizeDatabase(attrs.data));
    }
    return { ...node, attrs: { ...attrs, id, data: null } };
  });
  return { json: mapped, databases };
}

/** Stores extracted databases in `doc` (diffs: unchanged keys are kept). */
export function storeDatabases(
  doc: Y.Doc,
  databases: Map<string, DatabaseData>,
  origin: unknown = null,
) {
  for (const [id, data] of databases) writeDatabase(doc, id, data, origin);
}
