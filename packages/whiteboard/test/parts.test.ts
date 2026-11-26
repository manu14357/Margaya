import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createElement, updateElement } from "../src/create.js";
import type {
  BoardElement,
  MindMapElement,
  MindMapNode,
  NoteElement,
} from "../src/elements.js";
import { BoardHistory } from "../src/history.js";
import {
  addMindMapChild,
  createMindMap,
  fitMindMap,
  mindMapRootPoint,
  moveMindMapNode,
  removeMindMapNode,
  setMindMapNodeText,
} from "../src/mindmap.js";
import {
  elementRecord,
  mergeText,
  partsMap,
  partsShapeError,
  readNodes,
  richFragment,
  sameContent,
  sameRecord,
  upgradeElement,
} from "../src/parts.js";
import type { RichBlock } from "../src/rich-text.js";
import { parseElement } from "../src/validate.js";
import {
  decodeBoardState,
  elementsMap,
  encodeBoardState,
  observeBoard,
  readElement,
  writeElements,
} from "../src/yjs.js";

const node = (id: string, parentId: string | null, text = id): MindMapNode => ({
  id,
  parentId,
  text,
  collapsed: false,
  width: 80,
  height: 30,
});

const sampleMap = (): MindMapElement =>
  createMindMap(
    [
      node("root", null, "Root"),
      node("a", "root", "Alpha"),
      node("b", "root", "Beta"),
    ],
    { x: 100, y: 100 },
    { id: "map" },
  );

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
};

const pair = (elements: BoardElement[]) => {
  const a = new Y.Doc();
  writeElements(a, elements);
  const b = new Y.Doc();
  sync(a, b);
  return { a, b };
};

const mapIn = (doc: Y.Doc) => readElement(doc, "map") as MindMapElement;

/** An edit to a map, as the editor writes it: refitted, one version up. */
const edit = (map: MindMapElement, nodes: MindMapNode[]) =>
  updateElement(map, fitMindMap(map, { nodes }));

const texts = (map: MindMapElement) =>
  Object.fromEntries(map.nodes.map((entry) => [entry.id, entry.text]));

const blocks = (...lines: string[]): RichBlock[] =>
  lines.map((line) => ({ type: "paragraph", spans: [{ text: line }] }));

const sampleNote = (rich: RichBlock[]): NoteElement =>
  ({ ...createElement("note", { id: "note" }), rich }) as NoteElement;

describe("structured element storage", () => {
  it("stores a mind map's topics in parts and reads the same map back", () => {
    const map = sampleMap();
    const doc = new Y.Doc();
    writeElements(doc, [map]);
    const record = elementsMap(doc).get("map") as unknown as Record<
      string,
      unknown
    >;
    expect(record.nodes).toBeUndefined();
    expect(Array.isArray(record.root)).toBe(true);
    const read = mapIn(doc);
    expect(read.nodes).toEqual(map.nodes);
    expect(read.x).toBeCloseTo(map.x);
    expect(read.width).toBeCloseTo(map.width);
    expect(parseElement(read)).toEqual(read);
  });

  it("stores formatted words in a shared document", () => {
    const rich: RichBlock[] = [
      { type: "heading", level: 2, spans: [{ text: "Plan" }] },
      {
        type: "paragraph",
        spans: [
          { text: "Read " },
          { text: "this", marks: ["bold"] },
          { text: " now", link: "https://example.com" },
        ],
      },
      { type: "todo", checked: true, spans: [{ text: "done" }] },
      { type: "bulleted", indent: 1, spans: [{ text: "deep" }] },
    ];
    const doc = new Y.Doc();
    writeElements(doc, [sampleNote(rich)]);
    const record = elementsMap(doc).get("note") as unknown as Record<
      string,
      unknown
    >;
    expect(record.rich).toBeUndefined();
    expect(record.text).toBeUndefined();
    const read = readElement(doc, "note") as NoteElement;
    expect(sameContent(read.rich, rich)).toBe(true);
    expect(read.text).toBe("Plan\nRead this now\ndone\ndeep");
    expect(richFragment(doc, "note")?.length).toBeGreaterThan(0);
  });

  it("reads boards saved whole and upgrades them on the first write", () => {
    const map = sampleMap();
    const doc = new Y.Doc();
    // The shape boards had before parts existed.
    elementsMap(doc).set(map.id, map);
    expect(mapIn(doc).nodes).toEqual(map.nodes);
    expect(partsMap(doc).has("map")).toBe(false);

    writeElements(doc, [updateElement(map, { locked: true })]);
    expect(partsMap(doc).has("map")).toBe(true);
    expect(
      (elementsMap(doc).get("map") as unknown as { nodes?: unknown }).nodes,
    ).toBeUndefined();
    expect(mapIn(doc).nodes).toEqual(map.nodes);
    expect(mapIn(doc).locked).toBe(true);
  });

  it("upgrades in place without a new version", () => {
    const note = sampleNote(blocks("one"));
    const doc = new Y.Doc();
    elementsMap(doc).set(note.id, note);
    expect(upgradeElement(doc, note.id)).toBe(true);
    expect(upgradeElement(doc, note.id)).toBe(false);
    const read = readElement(doc, note.id) as NoteElement;
    expect(read.version).toBe(note.version);
    expect(read.text).toBe("one");
  });

  it("round-trips through an encoded board state", () => {
    const state = encodeBoardState([sampleMap(), sampleNote(blocks("hi"))]);
    const { elements } = decodeBoardState(state);
    expect(elements.map((element) => element.type).sort()).toEqual([
      "mindmap",
      "note",
    ]);
    expect((elements.find((e) => e.type === "note") as NoteElement).text).toBe(
      "hi",
    );
  });
});

describe("concurrent mind map edits", () => {
  it("keeps both people's edits to different topics", () => {
    const { a, b } = pair([sampleMap()]);
    const fromA = mapIn(a);
    writeElements(a, [
      edit(fromA, setMindMapNodeText(fromA.nodes, "a", "Alpha from A")),
    ]);
    const fromB = mapIn(b);
    writeElements(b, [
      edit(fromB, setMindMapNodeText(fromB.nodes, "b", "Beta from B")),
    ]);
    sync(a, b);
    expect(texts(mapIn(a))).toEqual(texts(mapIn(b)));
    expect(texts(mapIn(a))).toMatchObject({
      a: "Alpha from A",
      b: "Beta from B",
    });
  });

  it("keeps topics both people added at once, and lays the map out again", () => {
    const { a, b } = pair([sampleMap()]);
    const rootBefore = mindMapRootPoint(mapIn(a));
    const fromA = mapIn(a);
    writeElements(a, [
      edit(fromA, addMindMapChild(fromA.nodes, "a", { id: "fromA" }).nodes),
    ]);
    const fromB = mapIn(b);
    writeElements(b, [
      edit(fromB, addMindMapChild(fromB.nodes, "b", { id: "fromB" }).nodes),
    ]);
    sync(a, b);
    const merged = mapIn(a);
    expect(merged.nodes.map((entry) => entry.id).sort()).toEqual(
      ["a", "b", "fromA", "fromB", "root"].sort(),
    );
    expect(mapIn(b).nodes).toEqual(merged.nodes);
    // The box follows the merged tree; the root stays where it was.
    const root = mindMapRootPoint(merged);
    expect(root.x).toBeCloseTo(rootBefore.x);
    expect(root.y).toBeCloseTo(rootBefore.y);
    expect(parseElement(merged)?.nodes).toEqual(merged.nodes);
  });

  it("merges two people typing in the same topic", () => {
    const { a, b } = pair([sampleMap()]);
    const fromA = mapIn(a);
    writeElements(a, [
      edit(fromA, setMindMapNodeText(fromA.nodes, "a", "Alpha one")),
    ]);
    const fromB = mapIn(b);
    writeElements(b, [
      edit(fromB, setMindMapNodeText(fromB.nodes, "a", "My Alpha")),
    ]);
    sync(a, b);
    expect(texts(mapIn(a)).a).toBe("My Alpha one");
    expect(texts(mapIn(b)).a).toBe("My Alpha one");
  });

  it("keeps a sibling order change while another topic is added", () => {
    const { a, b } = pair([sampleMap()]);
    const fromA = mapIn(a);
    const moved = moveMindMapNode(fromA.nodes, "b", "root", 0);
    writeElements(a, [edit(fromA, moved as MindMapNode[])]);
    const fromB = mapIn(b);
    writeElements(b, [
      edit(fromB, addMindMapChild(fromB.nodes, "root", { id: "c" }).nodes),
    ]);
    sync(a, b);
    const order = mapIn(a)
      .nodes.filter((entry) => entry.parentId === "root")
      .map((entry) => entry.id);
    expect(order.indexOf("b")).toBeLessThan(order.indexOf("a"));
    expect(order).toContain("c");
  });

  it("does not take back a collaborator's edit when writing from an older copy", () => {
    const doc = new Y.Doc();
    writeElements(doc, [sampleMap()]);
    const start = mapIn(doc);
    // A collaborator renames a topic during a drag of the whole map.
    const current = mapIn(doc);
    writeElements(doc, [
      edit(current, setMindMapNodeText(current.nodes, "b", "Renamed")),
    ]);
    const dragged = {
      ...updateElement(start, { x: start.x + 50 }),
      version: mapIn(doc).version + 1,
    };
    writeElements(doc, [dragged], undefined, { base: () => start });
    expect(texts(mapIn(doc)).b).toBe("Renamed");
    // The map moved: its root is 50 units right of where it started.
    expect(mindMapRootPoint(mapIn(doc)).x).toBeCloseTo(
      mindMapRootPoint(start).x + 50,
    );
  });

  it("removes a branch someone else is not editing, and repairs orphans", () => {
    const { a, b } = pair([sampleMap()]);
    const fromA = mapIn(a);
    writeElements(a, [edit(fromA, removeMindMapNode(fromA.nodes, "a").nodes)]);
    const fromB = mapIn(b);
    writeElements(b, [
      edit(fromB, addMindMapChild(fromB.nodes, "a", { id: "late" }).nodes),
    ]);
    sync(a, b);
    const merged = mapIn(a);
    expect(merged.nodes.some((entry) => entry.id === "a")).toBe(false);
    // The topic added under the removed one hangs off the root instead.
    expect(merged.nodes.find((entry) => entry.id === "late")?.parentId).toBe(
      "root",
    );
  });

  it("undoes only its own step", () => {
    const doc = new Y.Doc();
    writeElements(doc, [sampleMap()]);
    const history = new BoardHistory();
    const before = mapIn(doc);
    const mine = edit(before, setMindMapNodeText(before.nodes, "a", "Mine"));
    writeElements(doc, [mine]);
    history.record([before], [mine]);
    const now = mapIn(doc);
    writeElements(doc, [
      edit(now, setMindMapNodeText(now.nodes, "b", "Theirs")),
    ]);
    const bases = new Map<string, BoardElement>();
    const writes = history.undo((id) => readElement(doc, id), bases);
    writeElements(doc, writes, undefined, { base: (id) => bases.get(id) });
    expect(texts(mapIn(doc))).toMatchObject({ a: "Alpha", b: "Theirs" });
  });
});

describe("concurrent rich text edits", () => {
  const firstText = (fragment: Y.XmlFragment, block: number) => {
    const element = fragment.get(block) as Y.XmlElement;
    return element.get(0) as Y.XmlText;
  };

  it("merges edits to different blocks and typing in one block", () => {
    const { a, b } = pair([sampleNote(blocks("first", "second"))]);
    const fa = richFragment(a, "note") as Y.XmlFragment;
    const fb = richFragment(b, "note") as Y.XmlFragment;
    // What the editor's binding does: edit the shared document in place.
    firstText(fa, 0).insert(5, " by A");
    firstText(fb, 1).insert(6, " by B");
    firstText(fb, 0).insert(0, "B: ");
    sync(a, b);
    const read = readElement(b, "note") as NoteElement;
    expect(read.text).toBe("B: first by A\nsecond by B");
    expect((readElement(a, "note") as NoteElement).text).toBe(read.text);
  });

  it("undoes a note edit without taking back a later edit to another block", () => {
    const doc = new Y.Doc();
    const note = sampleNote(blocks("one", "two"));
    writeElements(doc, [note]);
    const history = new BoardHistory();
    const mine = updateElement(note, { rich: blocks("one!", "two") });
    writeElements(doc, [mine]);
    history.record([note], [mine]);
    firstText(richFragment(doc, "note") as Y.XmlFragment, 1).insert(3, "?");
    const bases = new Map<string, BoardElement>();
    const writes = history.undo((id) => readElement(doc, id), bases);
    writeElements(doc, writes, undefined, { base: (id) => bases.get(id) });
    expect((readElement(doc, "note") as NoteElement).text).toBe("one\ntwo?");
  });

  it("writes nothing when the words did not change", () => {
    const doc = new Y.Doc();
    const note = sampleNote(blocks("same"));
    writeElements(doc, [note]);
    const fragment = richFragment(doc, "note");
    let changes = 0;
    fragment?.observeDeep(() => changes++);
    writeElements(doc, [updateElement(note, { x: 40 })]);
    expect(changes).toBe(0);
    expect(richFragment(doc, "note")).toBe(fragment);
  });

  it("reports a change inside parts once, with the element id", () => {
    const doc = new Y.Doc();
    writeElements(doc, [sampleNote(blocks("x"))]);
    const seen: string[][] = [];
    const stop = observeBoard(doc, (ids) => seen.push([...ids]));
    firstText(richFragment(doc, "note") as Y.XmlFragment, 0).insert(1, "y");
    writeElements(doc, [
      updateElement(readElement(doc, "note") as NoteElement, { x: 5 }),
    ]);
    stop();
    expect(seen).toEqual([["note"], ["note"]]);
  });
});

describe("parts validation", () => {
  it("accepts what the board writes", () => {
    const doc = new Y.Doc();
    writeElements(doc, [sampleMap(), sampleNote(blocks("ok"))]);
    expect(partsShapeError(partsMap(doc).get("map"), "mindmap")).toBeNull();
    expect(partsShapeError(partsMap(doc).get("note"), "note")).toBeNull();
    const map = mapIn(doc);
    expect(sameRecord(elementsMap(doc).get("map"), elementRecord(map))).toBe(
      true,
    );
  });

  it("refuses foreign shapes", () => {
    const doc = new Y.Doc();
    writeElements(doc, [sampleMap(), sampleNote(blocks("ok"))]);
    const parts = partsMap(doc);
    const mapEntry = parts.get("map") as Y.Map<unknown>;
    const nodes = mapEntry.get("nodes") as Y.Map<Y.Map<unknown>>;
    (nodes.get("a") as Y.Map<unknown>).set("script", "x");
    expect(partsShapeError(mapEntry, "mindmap")).toBe("node key");
    (nodes.get("a") as Y.Map<unknown>).delete("script");
    (nodes.get("a") as Y.Map<unknown>).set("text", "plain string");
    expect(partsShapeError(mapEntry, "mindmap")).toBe("text");

    const fragment = richFragment(doc, "note") as Y.XmlFragment;
    fragment.push([new Y.XmlElement("script")]);
    expect(partsShapeError(parts.get("note"), "note")).toBe("node");
    fragment.delete(fragment.length - 1, 1);
    const text = (fragment.get(0) as Y.XmlElement).get(0) as Y.XmlText;
    text.format(0, 1, { link: { href: "javascript:alert(1)" } });
    expect(partsShapeError(parts.get("note"), "note")).toBe("link");
  });

  it("reads a tree whose values are of the wrong kind without trusting them", () => {
    const nodes = new Y.Doc().getMap<unknown>("n");
    const good = new Y.Map<unknown>();
    nodes.set("root", good);
    nodes.set("bad", "not a map");
    expect(readNodes(nodes)?.map((entry) => entry.id)).toEqual(["root"]);
    expect(readNodes("nope")).toBeNull();
  });
});

describe("text merging", () => {
  it("applies an edit made on an older copy onto the newer text", () => {
    const doc = new Y.Doc();
    const text = doc.getText("t");
    text.insert(0, "hello world");
    // Someone else changed the start; this edit changed the end.
    text.delete(0, 5);
    text.insert(0, "HELLO");
    mergeText(text, "hello world", "hello world!", 100);
    expect(text.toString()).toBe("HELLO world!");
  });

  it("caps the merged text", () => {
    const doc = new Y.Doc();
    const text = doc.getText("t");
    mergeText(text, "", "abcdef", 4);
    expect(text.toString()).toBe("abcd");
  });
});
