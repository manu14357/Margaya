import * as Y from "yjs";
import {
  assembleElement,
  BOARD_DOC,
  BOARD_LIMITS,
  type BoardElement,
  type BoardSettings,
  elementRecord,
  isStructured,
  parseElement,
  parseSettings,
  partsShapeError,
  sameContent,
  sameRecord,
  structuredContent,
} from "../board";

// What a client may put into a board document. Before an update is applied
// its structure is checked: plain JSON values in the element and settings
// maps, maps in the parts map, and below those only the nested kinds parts
// use (maps, text, the formatted-text document); no binary, embeds, lists,
// sub-documents or other root types. After it is applied, every changed
// element (its record and its parts) is run through the board model's
// validator and repaired or removed by the server.

const RECORD_ROOTS = new Set<string>([BOARD_DOC.elements, BOARD_DOC.settings]);

/** True for the shared types parts may nest (exact kinds, see parts.ts). */
function isPartType(type: unknown): boolean {
  if (type instanceof Y.XmlHook) return false;
  return (
    type instanceof Y.Map ||
    type instanceof Y.Text ||
    type instanceof Y.XmlFragment
  );
}

/** Why an update's structure is refused, or null when it may be applied. */
export function boardUpdateShapeError(update: Uint8Array): string | null {
  const { structs } = Y.decodeUpdate(update);
  for (const struct of structs) {
    if (!(struct instanceof Y.Item)) continue;
    const content = struct.content;
    const plain =
      content instanceof Y.ContentAny || content instanceof Y.ContentDeleted;
    const nested =
      content instanceof Y.ContentString ||
      content instanceof Y.ContentFormat ||
      (content instanceof Y.ContentType && isPartType(content.type));
    if (!plain && !nested) return "only plain values are allowed";
    const parent = struct.parent;
    if (typeof parent === "string") {
      if (parent === BOARD_DOC.parts) {
        if (struct.parentSub === null) return "list content is not allowed";
        const map =
          content instanceof Y.ContentType &&
          content.type instanceof Y.Map &&
          !(content.type instanceof Y.XmlHook);
        if (!map && !(content instanceof Y.ContentDeleted)) {
          return "parts hold maps only";
        }
        continue;
      }
      if (!RECORD_ROOTS.has(parent)) return `unknown root ${parent}`;
      if (struct.parentSub === null) return "list content is not allowed";
      if (!plain) return "only plain values are allowed";
    }
    // An ID parent (or one inherited from a neighbour) is a nested type:
    // only parts have those, and they are checked once applied.
  }
  return null;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export type ElementRepair = {
  /** Keys to delete: unrecoverable values, or over the element limit. */
  remove: string[];
  /** Values to replace with their validated form. */
  replace: BoardElement[];
};

export type BoardRepair = ElementRepair & {
  /** Parts entries to delete: no element, or not a structured one. */
  dropParts: string[];
  /** Structured elements whose parts entry is rebuilt from scratch. */
  rebuild: BoardElement[];
  /** Structured elements whose parts content is written again, bounded. */
  content: BoardElement[];
};

const bump = (element: BoardElement): BoardElement => ({
  ...element,
  version: element.version + 1,
});

/**
 * The repairs for changed element ids, records and parts alike. `added`
 * lists the record keys this change created; past the limit those are
 * removed, newest last.
 */
export function boardRepairs(
  doc: Y.Doc,
  changedKeys: Iterable<string>,
  added: ReadonlySet<string>,
): BoardRepair {
  const records = doc.getMap<unknown>(BOARD_DOC.elements);
  const parts = doc.getMap<unknown>(BOARD_DOC.parts);
  const repair: BoardRepair = {
    remove: [],
    replace: [],
    dropParts: [],
    rebuild: [],
    content: [],
  };
  let overLimit = records.size - BOARD_LIMITS.maxElements;
  for (const key of changedKeys) {
    if (!records.has(key)) {
      if (parts.has(key)) repair.dropParts.push(key);
      continue;
    }
    if (overLimit > 0 && added.has(key)) {
      repair.remove.push(key);
      overLimit--;
      continue;
    }
    const value = records.get(key);
    const entry = parts.get(key);
    const merged =
      key.length <= BOARD_LIMITS.maxIdLength
        ? assembleElement(value, entry)
        : undefined;
    const parsed = merged ? parseElement(merged) : null;
    if (!parsed || parsed.id !== key) {
      repair.remove.push(key);
      continue;
    }
    if (!isStructured(parsed) || entry === undefined) {
      // A simple element, or one saved whole (older boards and clients).
      if (entry !== undefined) repair.dropParts.push(key);
      // One version up, so editors that compare versions take the repair.
      if (!sameJson(parsed, value)) repair.replace.push(bump(parsed));
      continue;
    }
    if (partsShapeError(entry, parsed.type) !== null) {
      repair.rebuild.push(bump(parsed));
      continue;
    }
    if (!sameRecord(value, elementRecord(parsed))) {
      repair.replace.push(bump(parsed));
    } else if (
      !sameContent(
        structuredContent(merged as BoardElement),
        structuredContent(parsed),
      )
    ) {
      repair.content.push(parsed);
    }
  }
  return repair;
}

/**
 * The repairs for changed keys of the element map alone (the record half
 * of `boardRepairs`).
 */
export function elementRepairs(
  map: Y.Map<unknown>,
  changedKeys: Iterable<string>,
  added: ReadonlySet<string>,
): ElementRepair {
  const doc = map.doc;
  if (!doc) return { remove: [], replace: [] };
  const { remove, replace, rebuild, content } = boardRepairs(
    doc,
    changedKeys,
    added,
  );
  return { remove, replace: [...replace, ...rebuild, ...content] };
}

export function hasBoardRepairs(repair: BoardRepair): boolean {
  return (
    repair.remove.length > 0 ||
    repair.replace.length > 0 ||
    repair.dropParts.length > 0 ||
    repair.rebuild.length > 0 ||
    repair.content.length > 0
  );
}

export type SettingsRepair = {
  remove: string[];
  set: Partial<BoardSettings>;
};

/** Repairs for the settings map: unknown keys go, values are validated. */
export function settingsRepairs(map: Y.Map<unknown>): SettingsRepair {
  const raw = Object.fromEntries(map.entries());
  const parsed = parseSettings(raw);
  const known = new Set(Object.keys(parsed));
  const remove = [...map.keys()].filter((key) => !known.has(key));
  const set: Partial<BoardSettings> = {};
  for (const [key, value] of Object.entries(parsed) as [
    keyof BoardSettings,
    BoardSettings[keyof BoardSettings],
  ][]) {
    if (map.has(key) && !sameJson(map.get(key), value)) {
      (set as Record<string, unknown>)[key] = value;
    }
  }
  return { remove, set };
}

export function hasRepairs(
  elements: ElementRepair,
  settings: SettingsRepair | null,
): boolean {
  return (
    elements.remove.length > 0 ||
    elements.replace.length > 0 ||
    (settings !== null &&
      (settings.remove.length > 0 || Object.keys(settings.set).length > 0))
  );
}
