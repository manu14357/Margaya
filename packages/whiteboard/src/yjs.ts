// The shared board document. Each element has a plain JSON record under its
// id in one Y.Map; an edit replaces the whole record. Yjs settles concurrent
// writes to one key on its own, so every replica converges; `writeElements`
// additionally refuses to overwrite a newer local copy. Mind maps and
// formatted text keep their content in nested types beside the record (see
// parts.ts), so concurrent edits inside them merge.

import * as Y from "yjs";
import { isNewer } from "./create.js";
import {
  BOARD_DOC,
  type BoardElement,
  type BoardSettings,
  DEFAULT_BOARD_SETTINGS,
} from "./elements.js";
import { sortByOrder } from "./order.js";
import { assembleElement, partsMap, storeElement } from "./parts.js";
import { parseSettings } from "./validate.js";

/**
 * The element records. A structured element's record lacks its content:
 * read elements with `readElement(s)`, which put the two together.
 */
export function elementsMap(doc: Y.Doc): Y.Map<BoardElement> {
  return doc.getMap<BoardElement>(BOARD_DOC.elements);
}

export function settingsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(BOARD_DOC.settings);
}

export type ReadOptions = { includeDeleted?: boolean };

/** All elements, bottom first; tombstones only when asked for. */
export function readElements(
  doc: Y.Doc,
  options?: ReadOptions,
): BoardElement[] {
  const elements: BoardElement[] = [];
  const parts = partsMap(doc);
  for (const [id, record] of elementsMap(doc).entries()) {
    // Remote peers can store anything; skip values that are not objects.
    if (typeof record !== "object" || record === null) continue;
    if (!options?.includeDeleted && record.deleted) continue;
    const element = assembleElement(record, parts.get(id));
    if (element) elements.push(element);
  }
  return sortByOrder(elements);
}

export function readElement(doc: Y.Doc, id: string): BoardElement | undefined {
  return assembleElement(elementsMap(doc).get(id), partsMap(doc).get(id));
}

export type WriteOptions = {
  /**
   * The element each write was computed from, when that may be older than
   * the document (a gesture's start, an undo step): content inside mind
   * maps and formatted text then only takes what changed from it, so edits
   * a collaborator made since survive.
   */
  base?: (id: string) => BoardElement | undefined;
};

/**
 * Writes elements in one transaction. An element is skipped when the stored
 * copy is the same or newer (see `isNewer`). Returns the elements written.
 */
export function writeElements(
  doc: Y.Doc,
  elements: Iterable<BoardElement>,
  origin?: unknown,
  options?: WriteOptions,
): BoardElement[] {
  const map = elementsMap(doc);
  const written: BoardElement[] = [];
  doc.transact(() => {
    for (const element of elements) {
      const stored = map.get(element.id);
      if (
        stored &&
        typeof stored === "object" &&
        !isNewer(element, stored as BoardElement)
      )
        continue;
      storeElement(doc, element, options?.base?.(element.id));
      written.push(element);
    }
  }, origin);
  return written;
}

export function readSettings(doc: Y.Doc): BoardSettings {
  return parseSettings(settingsMap(doc).toJSON());
}

export function writeSettings(
  doc: Y.Doc,
  patch: Partial<BoardSettings>,
  origin?: unknown,
): void {
  const map = settingsMap(doc);
  doc.transact(() => {
    for (const key of Object.keys(
      DEFAULT_BOARD_SETTINGS,
    ) as (keyof BoardSettings)[]) {
      const value = patch[key];
      if (value !== undefined && map.get(key) !== value) map.set(key, value);
    }
  }, origin);
}

/**
 * Calls `listener` once per transaction with the ids of the elements it
 * changed (added, replaced, removed, or edited inside their parts). Returns
 * a function that stops listening.
 */
export function observeBoard(
  doc: Y.Doc,
  listener: (changedIds: Set<string>, transaction: Y.Transaction) => void,
): () => void {
  const map = elementsMap(doc);
  const parts = partsMap(doc);
  let pending: Set<string> | null = null;
  const onRecords = (event: Y.YMapEvent<BoardElement>) => {
    pending ??= new Set();
    for (const key of event.keysChanged) pending.add(key);
  };
  const onParts = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    pending ??= new Set();
    for (const event of events) {
      if (event.target === parts) {
        for (const key of event.keys.keys()) pending.add(key);
        continue;
      }
      const id = event.path[0];
      if (typeof id === "string") pending.add(id);
    }
  };
  // A transaction's observers all run before this, so the records and parts
  // it changed are reported together.
  const flush = (transaction: Y.Transaction) => {
    if (!pending) return;
    const ids = pending;
    pending = null;
    listener(ids, transaction);
  };
  map.observe(onRecords);
  parts.observeDeep(onParts);
  doc.on("afterTransaction", flush);
  return () => {
    map.unobserve(onRecords);
    parts.unobserveDeep(onParts);
    doc.off("afterTransaction", flush);
  };
}

/** Calls `listener` after any transaction that changed board settings. */
export function observeSettings(
  doc: Y.Doc,
  listener: (settings: BoardSettings, transaction: Y.Transaction) => void,
): () => void {
  const map = settingsMap(doc);
  const handler = (event: Y.YMapEvent<unknown>) => {
    listener(readSettings(doc), event.transaction);
  };
  map.observe(handler);
  return () => map.unobserve(handler);
}

export function createBoardDoc(
  elements?: Iterable<BoardElement>,
  settings?: Partial<BoardSettings>,
): Y.Doc {
  const doc = new Y.Doc();
  if (elements) writeElements(doc, elements);
  if (settings) writeSettings(doc, settings);
  return doc;
}

/** A Yjs update that recreates a board with these elements and settings. */
export function encodeBoardState(
  elements: Iterable<BoardElement>,
  settings?: Partial<BoardSettings>,
): Uint8Array {
  const doc = createBoardDoc(elements, settings);
  try {
    return Y.encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

/** Reads a stored Yjs update; tombstones are left out unless asked for. */
export function decodeBoardState(
  update: Uint8Array,
  options?: ReadOptions,
): { elements: BoardElement[]; settings: BoardSettings } {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, update);
    return {
      elements: readElements(doc, options),
      settings: readSettings(doc),
    };
  } finally {
    doc.destroy();
  }
}
