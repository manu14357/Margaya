import {
  type BoardElement,
  createElement,
  type MindMapElement,
  mindMapGeometry,
  mindMapTogglePoint,
  readElements,
  writeElements,
} from "@margaya/whiteboard";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { BoardController, type ControllerOptions } from "./controller";
import {
  activeNodeId,
  createMindMapAt,
  mindMapFromNodes,
  mindMapKey,
  mindMapPress,
  outlineSource,
  pasteIntoMindMap,
  pickNode,
  selectedMindMap,
  setMindMapLabels,
  topicDrafts,
  turnIntoMindMap,
} from "./mindmap";

const controllers: BoardController[] = [];

function setup(
  elements: BoardElement[] = [],
  options: Partial<ControllerOptions> = {},
) {
  const doc = new Y.Doc();
  if (elements.length > 0) writeElements(doc, elements, "seed");
  const c = new BoardController({
    doc,
    awareness: null,
    readOnly: false,
    user: { id: "me", name: "Me", color: "#2563eb" },
    whiteboardId: "board-1",
    theme: "light",
    imageUrl: (id) => `/assets/${id}`,
    isPublic: false,
    ...options,
  });
  c.callbacks = { notice: vi.fn() };
  setMindMapLabels(c, { root: "Central topic", topic: (i) => `Topic ${i}` });
  controllers.push(c);
  return { doc, c };
}

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});

function onlyMap(c: BoardController): MindMapElement {
  const map = selectedMindMap(c);
  if (!map) throw new Error("no map selected");
  return map;
}

const node = (id: string, parentId: string | null, text = id) => ({
  id,
  parentId,
  text,
  collapsed: false,
  width: 0,
  height: 0,
});

function mapWith(c: BoardController) {
  const map = mindMapFromNodes(
    c,
    [
      node("root", null, "Plan"),
      node("a", "root", "Goals"),
      node("a1", "a", "Ship"),
      node("b", "root", "Risks"),
    ],
    { x: 0, y: 0 },
    { layout: "right" },
  );
  c.insert([map], { select: false });
  pickNode(c, map.id, "root");
  return map;
}

describe("mind maps in the editor", () => {
  it("places a new map with the tool and edits its root", () => {
    const { doc, c } = setup();
    expect(createMindMapAt(c, { x: 100, y: 50 })).toBe(true);
    const map = onlyMap(c);
    expect(map.nodes.map((entry) => entry.text)).toEqual([
      "Central topic",
      "Topic 1",
      "Topic 2",
      "Topic 3",
    ]);
    expect(activeNodeId(c)).toBe(map.nodes[0]?.id);
    expect(c.state.mindMapEditing).toBe(true);
    expect(readElements(doc).some((element) => element.id === map.id)).toBe(
      true,
    );
  });

  it("grows the tree with Tab and Enter and removes branches with Delete", () => {
    const { c } = setup();
    mapWith(c);
    pickNode(c, onlyMap(c).id, "a");
    expect(mindMapKey(c, { key: "Tab" })).toBe(true);
    const child = activeNodeId(c);
    expect(onlyMap(c).nodes.find((entry) => entry.id === child)?.parentId).toBe(
      "a",
    );
    expect(c.state.mindMapEditing).toBe(true);
    c.update((state) => ({ ...state, mindMapEditing: false }));

    pickNode(c, onlyMap(c).id, "a");
    mindMapKey(c, { key: "Enter" });
    const sibling = activeNodeId(c);
    const siblings = onlyMap(c)
      .nodes.filter((entry) => entry.parentId === "root")
      .map((entry) => entry.id);
    expect(siblings).toEqual(["a", sibling, "b"]);
    c.update((state) => ({ ...state, mindMapEditing: false }));

    pickNode(c, onlyMap(c).id, "a");
    expect(mindMapKey(c, { key: "Delete" })).toBe(true);
    expect(onlyMap(c).nodes.some((entry) => entry.id === "a1")).toBe(false);
    // Delete on the root is the board's: it deletes the whole map.
    pickNode(c, onlyMap(c).id, "root");
    expect(mindMapKey(c, { key: "Delete" })).toBe(false);
  });

  it("moves between topics with the arrows and Shift+Tab", () => {
    const { c } = setup();
    mapWith(c);
    mindMapKey(c, { key: "ArrowRight" });
    expect(["a", "b"]).toContain(activeNodeId(c));
    pickNode(c, onlyMap(c).id, "a1");
    mindMapKey(c, { key: "Tab", shiftKey: true });
    expect(activeNodeId(c)).toBe("a");
    mindMapKey(c, { key: "ArrowDown" });
    expect(activeNodeId(c)).toBe("b");
    // Mod+arrows stay with the board (they add connected shapes).
    expect(mindMapKey(c, { key: "ArrowDown", ctrlKey: true })).toBe(false);
  });

  it("refuses writes on a read-only board but still moves the pick", () => {
    const { c } = setup();
    mapWith(c);
    c.setOptions({ readOnly: true });
    pickNode(c, onlyMap(c).id, "a");
    const before = onlyMap(c).nodes.length;
    mindMapKey(c, { key: "Tab" });
    expect(onlyMap(c).nodes).toHaveLength(before);
    mindMapKey(c, { key: "ArrowDown" });
    expect(activeNodeId(c)).toBe("b");
  });

  it("drags a topic onto another branch in one undo step", () => {
    const { c } = setup();
    const map = mapWith(c);
    const current = onlyMap(c);
    const geometry = mindMapGeometry(current);
    const a1 = geometry.byId.get("a1");
    const b = geometry.byId.get("b");
    if (!a1 || !b) throw new Error("boxes");
    const from = { x: current.x + a1.x + 4, y: current.y + a1.y + 4 };
    const onto = { x: current.x + b.x + 4, y: current.y + b.y + 4 };
    const press = mindMapPress(c, current, from, 0);
    expect(press.handled).toBe(true);
    press.gesture?.move({ x: from.x + 30, y: from.y + 30 });
    press.gesture?.move(onto);
    press.gesture?.up(onto);
    expect(onlyMap(c).nodes.find((entry) => entry.id === "a1")?.parentId).toBe(
      "b",
    );
    c.undo();
    const undone = c.get(map.id) as MindMapElement;
    expect(undone.nodes.find((entry) => entry.id === "a1")?.parentId).toBe("a");
  });

  it("lets the root move the whole map", () => {
    const { c } = setup();
    mapWith(c);
    const current = onlyMap(c);
    const root = mindMapGeometry(current).byId.get("root");
    if (!root) throw new Error("root");
    const press = mindMapPress(
      c,
      current,
      { x: current.x + root.x + 2, y: current.y + root.y + 2 },
      0,
    );
    expect(press).toEqual({ handled: false, gesture: null });
  });

  it("folds a branch from its collapse button", () => {
    const { c } = setup();
    mapWith(c);
    const current = onlyMap(c);
    const a = mindMapGeometry(current).byId.get("a");
    if (!a) throw new Error("a");
    const toggle = mindMapTogglePoint(a);
    const press = mindMapPress(
      c,
      current,
      { x: current.x + toggle.x, y: current.y + toggle.y },
      0,
    );
    expect(press.handled).toBe(true);
    expect(onlyMap(c).nodes.find((entry) => entry.id === "a")?.collapsed).toBe(
      true,
    );
  });

  it("pastes an outline below the picked topic", () => {
    const { c } = setup();
    mapWith(c);
    pickNode(c, onlyMap(c).id, "b");
    expect(pasteIntoMindMap(c, "- Budget\n  - Hiring", null)).toBe(true);
    const nodes = onlyMap(c).nodes;
    const budget = nodes.find((entry) => entry.text === "Budget");
    expect(budget?.parentId).toBe("b");
    expect(nodes.find((entry) => entry.text === "Hiring")?.parentId).toBe(
      budget?.id,
    );
  });

  it("turns a text holding an outline into a mind map", () => {
    const text = createElement("text", {
      id: "t1",
      text: "Launch\n- Marketing\n- Sales",
      x: 10,
      y: 10,
      width: 200,
      height: 80,
    });
    const { c } = setup([text]);
    expect(outlineSource(c.get("t1"))).not.toBeNull();
    expect(turnIntoMindMap(c, "t1")).toBe(true);
    expect(c.get("t1")).toBeUndefined();
    expect(onlyMap(c).nodes.map((entry) => entry.text)).toEqual([
      "Launch",
      "Marketing",
      "Sales",
    ]);
    // One undo brings the text back.
    c.undo();
    expect(c.get("t1")?.type).toBe("text");
  });

  it("drafts tasks for a topic or a whole branch, with its path", () => {
    const { c } = setup();
    mapWith(c);
    const map = onlyMap(c);
    expect(topicDrafts(map, "a1", false)).toEqual([
      { nodeId: "a1", title: "Ship", description: "Plan › Goals" },
    ]);
    expect(topicDrafts(map, "a", true).map((draft) => draft.title)).toEqual([
      "Goals",
      "Ship",
    ]);
    // A branch from the root converts its topics, not the root itself.
    expect(topicDrafts(map, "root", true).map((draft) => draft.title)).toEqual([
      "Goals",
      "Ship",
      "Risks",
    ]);
  });
});

describe("finding topics", () => {
  it("lists each matching topic of a map as its own hit", async () => {
    const { searchBoard } = await import("./search-dialog");
    const { c } = setup();
    mapWith(c);
    const hits = searchBoard(c.scene.elements, "s", () => null);
    expect(hits.map((hit) => hit.nodeId)).toEqual(["a", "a1", "b"]);
  });

  it("finds file and link cards by the names they show", async () => {
    const { searchBoard } = await import("./search-dialog");
    const file = createElement("attachment", { name: "Quarterly notes.txt" });
    const link = createElement("bookmark", {
      url: "https://example.com/roadmap",
      title: "Roadmap",
    });
    const find = (query: string) =>
      searchBoard([file, link], query, () => null).map((hit) => hit.id);
    expect(find("quarterly")).toEqual([file.id]);
    expect(find("roadmap")).toEqual([link.id]);
    expect(find("example.com")).toEqual([link.id]);
  });
});
