// Shared parts: the content of mind maps and formatted text, stored in
// nested Yjs types so concurrent edits merge instead of replacing each other.
//
// Every element keeps a plain JSON record in the `elements` map, written
// whole (last writer wins, see yjs.ts). Mind maps, notes and formatted free
// text also have an entry in the `parts` map under the same id:
//
//   parts[id] (Y.Map)
//     nodes (Y.Map, mind maps): one Y.Map per topic, keyed by topic id, with
//       parentId, order (a fractional key among its siblings), text (Y.Text),
//       collapsed, width and height
//     rich (Y.XmlFragment, notes and text): the in-place editor's document,
//       in the shape its collaboration binding reads and writes
//
// Two people editing different topics, or different blocks of one note, each
// change their own nested values; typing in one text merges character by
// character. The record then leaves out what the parts hold (a map's nodes,
// the rich text and its plain copy) and a map's record keeps the root's spot
// so a merged tree is laid out around the same root.
//
// Boards saved before parts existed keep the whole element in the record.
// They read as before and are moved to parts on their first write.

import * as Y from "yjs";
import {
  BOARD_DOC,
  BOARD_LIMITS,
  type BoardElement,
  type MindMapElement,
  type MindMapNode,
  type NoteElement,
  type TextElement,
} from "./elements.js";
import {
  MINDMAP_LIMITS,
  mindMapChildren,
  mindMapGeometry,
  normalizeMindMapNodes,
} from "./mindmap.js";
import { compareOrder, isValidOrder, orderBetween } from "./order.js";
import { type DocNode, docToRich, richToDoc } from "./rich-doc.js";
import { RICH_LIMITS, type RichBlock, richPlainText } from "./rich-text.js";
import { isValidId, isValidLink } from "./validate.js";

/** An element whose content lives in parts. */
export type StructuredElement =
  | MindMapElement
  | NoteElement
  | (TextElement & { rich: RichBlock[] });

type Raw = Record<string, unknown>;
type PartsEntry = Y.Map<unknown>;

export const PART_KEYS = { nodes: "nodes", rich: "rich" } as const;
const NODE_KEYS = new Set([
  "parentId",
  "order",
  "text",
  "collapsed",
  "width",
  "height",
]);

const isRecord = (value: unknown): value is Raw => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

// Exact kinds: XmlHook is a Y.Map, XmlElement a Y.XmlFragment and XmlText a
// Y.Text, and none of those may stand in for the plain kind.
const isPlainMap = (value: unknown): value is Y.Map<unknown> =>
  value instanceof Y.Map && !(value instanceof Y.XmlHook);
const isPlainText = (value: unknown): value is Y.Text =>
  value instanceof Y.Text && !(value instanceof Y.XmlText);
const isFragment = (value: unknown): value is Y.XmlFragment =>
  value instanceof Y.XmlFragment && !(value instanceof Y.XmlElement);

export function partsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(BOARD_DOC.parts);
}

/** True when the element's content is kept in parts. */
export function isStructured(
  element: BoardElement | undefined | null,
): element is StructuredElement {
  if (!element) return false;
  if (element.type === "mindmap" || element.type === "note") return true;
  return element.type === "text" && Array.isArray(element.rich);
}

// ---------------------------------------------------------------------------
// Records

const MINDMAP_BOX = ["x", "y", "width", "height", "root"] as const;

/**
 * What the `elements` map holds for an element: the element itself, or for
 * a structured one, the element without the content its parts hold.
 */
export function elementRecord(element: BoardElement): Raw {
  if (element.type === "mindmap") {
    const { nodes: _nodes, ...rest } = element;
    const { rootCentre } = mindMapGeometry(element);
    return { ...rest, root: [rootCentre.x, rootCentre.y] };
  }
  if (isStructured(element)) {
    const { rich: _rich, text: _text, ...rest } = element;
    return rest;
  }
  return element as unknown as Raw;
}

/**
 * True when a stored record says the same as `expected` (key order does not
 * matter). A mind map's box is laid out from its merged tree on every read,
 * so its stored box only has to be usable numbers.
 */
export function sameRecord(stored: unknown, expected: Raw): boolean {
  if (!isRecord(stored)) return false;
  if (expected.type !== "mindmap") return sameContent(stored, expected);
  const rest = (value: Raw) => {
    const copy = { ...value };
    for (const key of MINDMAP_BOX) delete copy[key];
    return copy;
  };
  const finite = (value: unknown) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) <= BOARD_LIMITS.maxCoordinate;
  const root = stored.root;
  return (
    sameContent(rest(stored), rest(expected)) &&
    finite(stored.x) &&
    finite(stored.y) &&
    Array.isArray(root) &&
    root.length === 2 &&
    root.every(
      (value) => finite(value) && Math.abs(value) <= BOARD_LIMITS.maxDimension,
    )
  );
}

/** Deep equality of JSON values, ignoring key order and undefined fields. */
export function sameContent(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, index) => sameContent(value, b[index]))
    );
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = (value: Raw) =>
    Object.keys(value).filter((key) => value[key] !== undefined);
  const aKeys = keys(a);
  const bKeys = keys(b);
  return (
    aKeys.length === bKeys.length &&
    aKeys.every((key) => sameContent(a[key], b[key]))
  );
}

// ---------------------------------------------------------------------------
// Reading

/**
 * The element a record and its parts entry describe. Values of the wrong
 * kind are skipped, never trusted; the server validates what it stores.
 */
export function assembleElement(
  record: unknown,
  entry: unknown,
): BoardElement | undefined {
  if (!isRecord(record)) return undefined;
  if (!isPlainMap(entry)) return record as unknown as BoardElement;
  if (record.type === "mindmap") {
    const nodes = readNodes(entry.get(PART_KEYS.nodes));
    if (!nodes) return record as unknown as BoardElement;
    return layOutMap(record, nodes);
  }
  if (record.type === "note" || record.type === "text") {
    const fragment = entry.get(PART_KEYS.rich);
    if (!isFragment(fragment)) return record as unknown as BoardElement;
    const rich = readRich(fragment);
    return {
      ...record,
      rich,
      text: richPlainText(rich).slice(0, BOARD_LIMITS.maxTextLength),
    } as unknown as BoardElement;
  }
  return record as unknown as BoardElement;
}

/** The map with its merged tree, laid out around the root the record keeps. */
function layOutMap(record: Raw, nodes: MindMapNode[]): BoardElement {
  const { root, ...rest } = record;
  const element = { ...rest, nodes } as unknown as MindMapElement;
  const geometry = mindMapGeometry(element);
  const num = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : 0;
  if (Array.isArray(root) && root.length === 2) {
    element.x = num(record.x) + num(root[0]) - geometry.rootCentre.x;
    element.y = num(record.y) + num(root[1]) - geometry.rootCentre.y;
  }
  element.width = geometry.width;
  element.height = geometry.height;
  return element;
}

const sizeOf = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(value, MINDMAP_LIMITS.maxNodeSize)
    : 0;

/**
 * A mind map's topics from its nodes map: siblings in key order, the tree
 * repaired (see normalizeMindMapNodes) and listed parents first.
 */
export function readNodes(value: unknown): MindMapNode[] | null {
  if (!isPlainMap(value)) return null;
  const entries: { node: MindMapNode; order: string }[] = [];
  value.forEach((raw, id) => {
    if (!isPlainMap(raw) || !isValidId(id)) return;
    const parentId = raw.get("parentId");
    const order = raw.get("order");
    const text = raw.get("text");
    entries.push({
      order: typeof order === "string" ? order : "",
      node: {
        id,
        parentId: typeof parentId === "string" ? parentId : null,
        // Not cut here: the server compares this with the validated form
        // and shortens the stored text itself.
        text: isPlainText(text)
          ? text.toString()
          : typeof text === "string"
            ? text
            : "",
        collapsed: raw.get("collapsed") === true,
        width: sizeOf(raw.get("width")),
        height: sizeOf(raw.get("height")),
      },
    });
  });
  entries.sort(
    (a, b) =>
      compareOrder(a.order, b.order) || compareOrder(a.node.id, b.node.id),
  );
  const tree = normalizeMindMapNodes(entries.map((entry) => entry.node));
  return parentsFirst(tree);
}

/** Depth-first, parents before children, siblings in list order. */
function parentsFirst(tree: MindMapNode[]): MindMapNode[] {
  const root = tree[0];
  if (!root) return [];
  const children = mindMapChildren(tree);
  const out: MindMapNode[] = [];
  const stack: MindMapNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop() as MindMapNode;
    out.push(node);
    const below = children.get(node.id);
    if (below) for (let i = below.length - 1; i >= 0; i--) stack.push(below[i]);
  }
  return out;
}

const MAX_XML_DEPTH = 32;

/** The editor document a fragment holds, as plain nodes. */
export function fragmentToDoc(fragment: Y.XmlFragment): DocNode {
  return { type: "doc", content: xmlChildren(fragment, 0) };
}

function xmlChildren(parent: Y.XmlFragment, depth: number): DocNode[] {
  const out: DocNode[] = [];
  if (depth > MAX_XML_DEPTH) return out;
  for (const child of parent.toArray()) {
    if (child instanceof Y.XmlText) {
      for (const op of child.toDelta() as {
        insert?: unknown;
        attributes?: Raw;
      }[]) {
        if (typeof op.insert !== "string" || !op.insert) continue;
        const marks: NonNullable<DocNode["marks"]> = [];
        for (const [key, value] of Object.entries(op.attributes ?? {})) {
          if (value === null || value === undefined) continue;
          marks.push({
            // Overlapping marks carry a "--hash" suffix; the name comes first.
            type: key.split("--")[0] as string,
            ...(isRecord(value) ? { attrs: value } : {}),
          });
        }
        out.push({
          type: "text",
          text: op.insert,
          ...(marks.length > 0 ? { marks } : {}),
        });
      }
    } else if (child instanceof Y.XmlElement) {
      const attrs = child.getAttributes() as Raw;
      out.push({
        type: child.nodeName,
        ...(Object.keys(attrs).length > 0 ? { attrs } : {}),
        content: xmlChildren(child, depth + 1),
      });
    }
  }
  return out;
}

/** The rich text a fragment holds. */
export function readRich(fragment: Y.XmlFragment): RichBlock[] {
  return docToRich(fragmentToDoc(fragment));
}

// ---------------------------------------------------------------------------
// Writing

/**
 * Stores an element (no version check: see writeElements). For a structured
 * element only the parts that changed are written. `base` is the element the
 * write was computed from, when that is older than what the document holds:
 * then only what changed from `base` is applied, so a collaborator's edits
 * to other topics (or to the same text) since then survive.
 */
export function storeElement(
  doc: Y.Doc,
  element: BoardElement,
  base?: BoardElement,
): void {
  const map = doc.getMap<unknown>(BOARD_DOC.elements);
  const parts = partsMap(doc);
  if (!isStructured(element)) {
    map.set(element.id, element);
    if (parts.has(element.id)) parts.delete(element.id);
    return;
  }
  map.set(element.id, elementRecord(element));
  const stored = parts.get(element.id);
  let from = base?.type === element.type ? base : undefined;
  let entry: PartsEntry;
  if (isPlainMap(stored)) entry = stored;
  else {
    entry = new Y.Map<unknown>();
    parts.set(element.id, entry);
    from = undefined;
  }
  if (element.type === "mindmap") {
    let nodes = entry.get(PART_KEYS.nodes);
    if (!isPlainMap(nodes)) {
      nodes = new Y.Map<unknown>();
      entry.set(PART_KEYS.nodes, nodes);
      from = undefined;
    }
    writeNodes(
      nodes as Y.Map<unknown>,
      element.nodes,
      from?.type === "mindmap" ? from.nodes : null,
    );
    return;
  }
  const fromRich =
    from && (from.type === "note" || from.type === "text") ? from.rich : null;
  writeRich(entry, element.rich, Array.isArray(fromRich) ? fromRich : null);
}

/**
 * Moves an element saved whole into parts without changing it (same
 * version). Returns false when there is nothing to move.
 */
export function upgradeElement(doc: Y.Doc, id: string): boolean {
  const record = doc.getMap<unknown>(BOARD_DOC.elements).get(id);
  if (!isRecord(record) || isPlainMap(partsMap(doc).get(id))) return false;
  const element = record as unknown as BoardElement;
  if (!isStructured(element)) return false;
  if (element.type === "mindmap" && !Array.isArray(element.nodes)) return false;
  storeElement(doc, element);
  return true;
}

/** The shared document of a note's or formatted text's words. */
export function richFragment(doc: Y.Doc, id: string): Y.XmlFragment | null {
  const entry = partsMap(doc).get(id);
  if (!isPlainMap(entry)) return null;
  const fragment = entry.get(PART_KEYS.rich);
  return isFragment(fragment) ? fragment : null;
}

function writeNodes(
  map: Y.Map<unknown>,
  next: readonly MindMapNode[],
  base: readonly MindMapNode[] | null,
): void {
  // Values that are not topics are dropped.
  for (const [key, value] of [...map.entries()]) {
    if (!isPlainMap(value)) map.delete(key);
  }
  const from = base ?? readNodes(map) ?? [];
  const fromById = new Map(from.map((node) => [node.id, node]));
  const nextIds = new Set(next.map((node) => node.id));
  for (const node of from) {
    if (!nextIds.has(node.id) && map.has(node.id)) map.delete(node.id);
  }
  for (const node of next) {
    const before = fromById.get(node.id);
    const entry = map.get(node.id);
    if (!isPlainMap(entry)) {
      // Removed by someone else since `base`: an edit does not bring it back.
      if (before && base) continue;
      const created = new Y.Map<unknown>();
      map.set(node.id, created);
      created.set("parentId", node.parentId);
      created.set("text", new Y.Text(node.text));
      created.set("collapsed", node.collapsed);
      created.set("width", node.width);
      created.set("height", node.height);
      continue;
    }
    for (const key of ["parentId", "collapsed", "width", "height"] as const) {
      if (before && before[key] === node[key]) continue;
      if (entry.get(key) !== node[key]) entry.set(key, node[key]);
    }
    const text = entry.get("text");
    if (!isPlainText(text)) {
      entry.set("text", new Y.Text(node.text));
    } else if (!before || before.text !== node.text) {
      mergeText(
        text,
        before ? before.text : text.toString(),
        node.text,
        MINDMAP_LIMITS.maxNodeText,
      );
    }
  }
  assignOrders(map, next, from);
}

/**
 * Gives every topic of `next` a sibling key. Topics that stay under the
 * same parent in the same relative order keep theirs; new and moved topics
 * get one between their neighbours.
 */
function assignOrders(
  map: Y.Map<unknown>,
  next: readonly MindMapNode[],
  from: readonly MindMapNode[],
): void {
  const fromParent = new Map(from.map((node) => [node.id, node.parentId]));
  const fromIndex = new Map<string, number>();
  const counts = new Map<string | null, number>();
  for (const node of from) {
    const index = counts.get(node.parentId) ?? 0;
    fromIndex.set(node.id, index);
    counts.set(node.parentId, index + 1);
  }
  const groups = new Map<string | null, string[]>();
  for (const node of next) {
    const list = groups.get(node.parentId);
    if (list) list.push(node.id);
    else groups.set(node.parentId, [node.id]);
  }
  for (const [parentId, ids] of groups) {
    const entries = ids.map((id) => map.get(id));
    const stayed = ids.map((id, index) => {
      const entry = entries[index];
      return (
        isPlainMap(entry) &&
        isValidOrder(entry.get("order")) &&
        fromParent.has(id) &&
        fromParent.get(id) === parentId
      );
    });
    const kept = longestRun(
      ids.map((id, index) =>
        stayed[index] ? (fromIndex.get(id) as number) : null,
      ),
    );
    const keys: (string | null)[] = ids.map((_, index) =>
      kept.has(index)
        ? ((entries[index] as Y.Map<unknown>).get("order") as string)
        : null,
    );
    for (let index = 0; index < ids.length; index++) {
      if (keys[index] !== null) continue;
      const entry = entries[index];
      if (!isPlainMap(entry)) continue;
      let low: string | null = null;
      for (let j = index - 1; j >= 0 && low === null; j--) low = keys[j];
      let high: string | null = null;
      for (let j = index + 1; j < ids.length && high === null; j++)
        high = keys[j];
      if (low !== null && high !== null && high <= low) high = null;
      const key = orderBetween(low, high);
      keys[index] = key;
      if (entry.get("order") !== key) entry.set("order", key);
    }
  }
}

/** Indexes of the longest increasing run of the non-null values. */
function longestRun(values: readonly (number | null)[]): Set<number> {
  const tails: number[] = [];
  const previous = new Array<number>(values.length).fill(-1);
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === null || value === undefined) continue;
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((values[tails[middle] as number] as number) < value) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[i] = tails[low - 1] as number;
    tails[low] = i;
  }
  const out = new Set<number>();
  let at = tails.length > 0 ? (tails[tails.length - 1] as number) : -1;
  while (at >= 0) {
    out.add(at);
    at = previous[at] as number;
  }
  return out;
}

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** The one replaced range that turns `from` into `to`. */
export function textSplice(
  from: string,
  to: string,
): { start: number; end: number; insert: string } {
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from.charCodeAt(start) === to.charCodeAt(start))
    start++;
  if (start > 0 && isHigh(from.charCodeAt(start - 1))) start--;
  let tail = 0;
  while (
    tail < max - start &&
    from.charCodeAt(from.length - 1 - tail) ===
      to.charCodeAt(to.length - 1 - tail)
  )
    tail++;
  if (tail > 0 && isLow(from.charCodeAt(from.length - tail))) tail--;
  return {
    start,
    end: from.length - tail,
    insert: to.slice(start, to.length - tail),
  };
}

/**
 * Applies the change from `base` to `next` onto a shared text that may have
 * changed since `base` (a collaborator typing too): both edits are kept.
 */
export function mergeText(
  text: Y.Text,
  base: string,
  next: string,
  limit: number,
): void {
  if (base === next) return;
  const stored = text.toString();
  const mine = textSplice(base, next);
  let start = mine.start;
  let end = mine.end;
  if (stored !== base) {
    const theirs = textSplice(base, stored);
    const shift = theirs.insert.length - (theirs.end - theirs.start);
    const map = (position: number, side: "start" | "end") => {
      if (position <= theirs.start) return position;
      if (position >= theirs.end) return position + shift;
      return side === "start"
        ? theirs.start + theirs.insert.length
        : theirs.start;
    };
    start = map(start, "start");
    end = Math.max(start, map(end, "end"));
  }
  start = Math.min(start, stored.length);
  end = Math.min(end, stored.length);
  if (end > start) text.delete(start, end - start);
  if (mine.insert) text.insert(start, mine.insert);
  if (text.length > limit) text.delete(limit, text.length - limit);
}

function writeRich(
  entry: PartsEntry,
  next: RichBlock[],
  base: RichBlock[] | null,
): void {
  const current = entry.get(PART_KEYS.rich);
  if (isFragment(current)) {
    // Unchanged words write nothing, so editors bound to them keep going.
    if (base && sameContent(base, next)) return;
    const stored = readRich(current);
    // Written from an older copy (an undo): only the blocks that changed
    // from it are taken, so a collaborator's later edits to others stay.
    const merged =
      base && !sameContent(base, stored)
        ? mergeBlocks(base, next, stored)
        : next;
    if (sameContent(stored, merged)) return;
    current.delete(0, current.length);
    fillFragment(current, richToDoc(merged).content ?? []);
    return;
  }
  const fragment = new Y.XmlFragment();
  entry.set(PART_KEYS.rich, fragment);
  fillFragment(fragment, richToDoc(next).content ?? []);
}

/** The one replaced run of blocks that turns one list into the other. */
function blockSplice(
  from: readonly RichBlock[],
  to: readonly RichBlock[],
): { start: number; end: number; insert: RichBlock[] } {
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && sameContent(from[start], to[start])) start++;
  let tail = 0;
  while (
    tail < max - start &&
    sameContent(from[from.length - 1 - tail], to[to.length - 1 - tail])
  )
    tail++;
  return {
    start,
    end: from.length - tail,
    insert: to.slice(start, to.length - tail),
  };
}

/** The change from base to next applied onto stored, block by block (see mergeText). */
export function mergeBlocks(
  base: readonly RichBlock[],
  next: readonly RichBlock[],
  stored: readonly RichBlock[],
): RichBlock[] {
  const mine = blockSplice(base, next);
  const theirs = blockSplice(base, stored);
  const shift = theirs.insert.length - (theirs.end - theirs.start);
  const map = (position: number, side: "start" | "end") => {
    if (position <= theirs.start) return position;
    if (position >= theirs.end) return position + shift;
    return side === "start"
      ? theirs.start + theirs.insert.length
      : theirs.start;
  };
  const start = Math.min(map(mine.start, "start"), stored.length);
  const end = Math.min(Math.max(start, map(mine.end, "end")), stored.length);
  return [...stored.slice(0, start), ...mine.insert, ...stored.slice(end)];
}

/** Writes editor nodes into a fragment the way the editor's binding does. */
function fillFragment(parent: Y.XmlFragment, nodes: readonly DocNode[]): void {
  let run: { insert: string; attributes: Raw }[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const text = new Y.XmlText();
    parent.push([text]);
    text.applyDelta(run);
    run = [];
  };
  for (const node of nodes) {
    if (node.type === "text") {
      if (!node.text) continue;
      const attributes: Raw = {};
      for (const mark of node.marks ?? []) {
        attributes[mark.type] = mark.attrs ? { ...mark.attrs } : {};
      }
      run.push({ insert: node.text, attributes });
      continue;
    }
    flush();
    const element = new Y.XmlElement(node.type);
    parent.push([element]);
    for (const [key, value] of Object.entries(node.attrs ?? {})) {
      if (value !== null && value !== undefined)
        element.setAttribute(key, value as string);
    }
    fillFragment(element, node.content ?? []);
  }
  flush();
}

// ---------------------------------------------------------------------------
// Validation (the server checks every parts entry a client changes)

/** Editor nodes, with the attributes each may carry. */
const RICH_NODES: Record<string, ReadonlySet<string>> = {
  paragraph: new Set(),
  heading: new Set(["level"]),
  bulletList: new Set(),
  orderedList: new Set(["start", "type"]),
  listItem: new Set(),
  taskList: new Set(),
  taskItem: new Set(["checked"]),
  blockquote: new Set(),
  codeBlock: new Set(["language"]),
  hardBreak: new Set(),
};
const RICH_FORMATS = new Set([
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "link",
]);
const LINK_ATTRS = new Set(["href", "target", "rel", "class"]);
const MAX_ATTR_LENGTH = 200;
const MAX_RICH_NODES = RICH_LIMITS.maxBlocks * 4;

const primitive = (value: unknown) =>
  value === null ||
  typeof value === "boolean" ||
  (typeof value === "number" && Number.isFinite(value)) ||
  (typeof value === "string" && value.length <= MAX_ATTR_LENGTH);

/**
 * Why a parts entry is not well formed for an element of `type`, or null.
 * Content limits (text length, tree repairs) are checked by comparing the
 * read element with its validated form; this checks the shape.
 */
export function partsShapeError(entry: unknown, type: string): string | null {
  if (!isPlainMap(entry)) return "entry";
  const expected = type === "mindmap" ? PART_KEYS.nodes : PART_KEYS.rich;
  if (type !== "mindmap" && type !== "note" && type !== "text") return "type";
  for (const key of entry.keys()) if (key !== expected) return "key";
  const value = entry.get(expected);
  return type === "mindmap" ? nodesShapeError(value) : richShapeError(value);
}

function nodesShapeError(value: unknown): string | null {
  if (!isPlainMap(value)) return "nodes";
  if (value.size > MINDMAP_LIMITS.maxNodes) return "too many nodes";
  for (const [id, node] of value.entries()) {
    if (!isValidId(id) || !isPlainMap(node)) return "node";
    for (const key of node.keys()) if (!NODE_KEYS.has(key)) return "node key";
    const parentId = node.get("parentId");
    if (parentId !== null && !isValidId(parentId)) return "parent";
    if (!isValidOrder(node.get("order"))) return "order";
    const text = node.get("text");
    if (!isPlainText(text)) return "text";
    for (const op of text.toDelta() as { insert?: unknown; attributes?: Raw }[])
      if (typeof op.insert !== "string" || op.attributes) return "text";
    if (typeof node.get("collapsed") !== "boolean") return "collapsed";
    for (const key of ["width", "height"]) {
      const size = node.get(key);
      if (
        typeof size !== "number" ||
        !Number.isFinite(size) ||
        size < 0 ||
        size > MINDMAP_LIMITS.maxNodeSize
      )
        return "size";
    }
  }
  return null;
}

function richShapeError(value: unknown): string | null {
  if (!isFragment(value)) return "rich";
  let count = 0;
  const walk = (parent: Y.XmlFragment, depth: number): string | null => {
    if (depth > MAX_XML_DEPTH) return "depth";
    for (const child of parent.toArray()) {
      if (++count > MAX_RICH_NODES) return "size";
      if (child instanceof Y.XmlText) {
        if (depth === 0) return "text at the top";
        for (const op of child.toDelta() as {
          insert?: unknown;
          attributes?: Raw;
        }[]) {
          if (typeof op.insert !== "string") return "embed";
          for (const [key, format] of Object.entries(op.attributes ?? {})) {
            if (!RICH_FORMATS.has(key)) return "format";
            if (format === null) continue;
            if (!isRecord(format)) return "format";
            if (key !== "link") {
              if (Object.keys(format).length > 0) return "format";
              continue;
            }
            if (!isValidLink(format.href)) return "link";
            for (const [name, attr] of Object.entries(format)) {
              if (!LINK_ATTRS.has(name) || !primitive(attr)) return "link";
            }
          }
        }
        continue;
      }
      if (!(child instanceof Y.XmlElement) || child instanceof Y.XmlHook)
        return "node";
      const allowed = RICH_NODES[child.nodeName];
      if (!allowed) return "node";
      for (const [name, attr] of Object.entries(child.getAttributes())) {
        if (!allowed.has(name) || !primitive(attr)) return "attribute";
      }
      const error = walk(child, depth + 1);
      if (error) return error;
    }
    return null;
  };
  return walk(value, 0);
}

/** The content the parts of an element hold, for comparing. */
export function structuredContent(
  element: BoardElement,
): MindMapNode[] | RichBlock[] | null {
  if (element.type === "mindmap") return [...element.nodes];
  if (isStructured(element)) return element.rich;
  return null;
}

/**
 * Replaces an element's parts entry with a fresh one built from `element`
 * (the server's repair for an entry that is not well formed).
 */
export function rebuildParts(doc: Y.Doc, element: BoardElement): void {
  partsMap(doc).delete(element.id);
  storeElement(doc, element);
}
