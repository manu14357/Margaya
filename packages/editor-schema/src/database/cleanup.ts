import * as Y from "yjs";
import { databasesMap } from "./yjs.js";

// Database data outlives its block for a while. Deleting a block from the
// body leaves its data in the databases map so undo (and redo) can bring
// the block back with every row intact; the server sweeps data no block
// has pointed at for longer than the grace window. A database's map holds
// `orphanedAt` (epoch ms) while it is unreferenced: the first sweep that
// finds it orphaned stamps it, a sweep that finds it referenced again
// clears the stamp, and a sweep after the window deletes it.

/** How long unreferenced database data is kept (undo, slow peers). */
export const DATABASE_ORPHAN_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

/** The key of the orphan stamp inside a database's map. */
export const DATABASE_ORPHANED_AT = "orphanedAt";

/** Ids of the database blocks in the doc's body fragment. */
export function referencedDatabaseIds(
  doc: Y.Doc,
  field = "default",
): Set<string> {
  const ids = new Set<string>();
  const walker = doc
    .getXmlFragment(field)
    .createTreeWalker(
      (node) =>
        node instanceof Y.XmlElement && node.nodeName === "pageDatabase",
    );
  for (const node of walker) {
    const id = (node as Y.XmlElement).getAttribute("id");
    if (typeof id === "string" && id) ids.add(id);
  }
  return ids;
}

export type DatabaseSweep = {
  /** Newly found unreferenced: stamped. */
  marked: string[];
  /** Referenced again: stamp cleared. */
  restored: string[];
  /** Unreferenced past the window: deleted. */
  removed: string[];
};

/**
 * Stamps, unstamps and deletes database data by whether a block still
 * points at it, in one transaction with `origin` (none when nothing
 * changes). Entries that aren't maps (never written by Margaya) go too.
 */
export function sweepOrphanedDatabases(
  doc: Y.Doc,
  {
    now = Date.now(),
    graceMs = DATABASE_ORPHAN_GRACE_MS,
    origin = null,
    field = "default",
  }: {
    now?: number;
    graceMs?: number;
    origin?: unknown;
    field?: string;
  } = {},
): DatabaseSweep {
  const result: DatabaseSweep = { marked: [], restored: [], removed: [] };
  const map = databasesMap(doc);
  if (map.size === 0) return result;
  const referenced = referencedDatabaseIds(doc, field);
  for (const [id, value] of map.entries()) {
    if (!(value instanceof Y.Map)) {
      result.removed.push(id);
      continue;
    }
    const stamp = value.get(DATABASE_ORPHANED_AT);
    if (referenced.has(id)) {
      if (stamp !== undefined) result.restored.push(id);
      continue;
    }
    if (typeof stamp !== "number" || !Number.isFinite(stamp) || stamp > now) {
      result.marked.push(id);
    } else if (now - stamp >= graceMs) {
      result.removed.push(id);
    }
  }
  if (
    result.marked.length + result.restored.length + result.removed.length ===
    0
  ) {
    return result;
  }
  doc.transact(() => {
    for (const id of result.removed) map.delete(id);
    for (const id of result.marked) {
      (map.get(id) as Y.Map<unknown>).set(DATABASE_ORPHANED_AT, now);
    }
    for (const id of result.restored) {
      (map.get(id) as Y.Map<unknown>).delete(DATABASE_ORPHANED_AT);
    }
  }, origin);
  return result;
}
