import {
  addMindMapChild,
  addMindMapSibling,
  applyMindMapDrop,
  type BoardElement,
  createMindMap,
  fitMindMap,
  looksLikeOutline,
  type MindMapDirection,
  type MindMapDrop,
  type MindMapElement,
  type MindMapLayout,
  type MindMapNode,
  type MindMapStyle,
  mindMapAncestors,
  mindMapDropTarget,
  mindMapGeometry,
  mindMapHitAt,
  mindMapNeighbour,
  mindMapSubtree,
  newMindMapNodeId,
  outlineToMindMapNodes,
  outlineUnderNode,
  parseOutline,
  removeMindMapNode,
  setMindMapCollapsed,
  setMindMapNodeText,
  updateElement,
} from "@margaya/whiteboard";
import type { BoardController } from "./controller";
import { measureText } from "./measure";
import { setSelection } from "./store";

// Mind maps in the editor: picking topics, the keys that grow the tree,
// dragging a topic to another branch, collapsing, pasting outlines and
// turning topics into tasks. Every change refits the map (sizes, layout,
// box) and is written as one element edit, so collaborators see it live and
// one undo takes it back.

type Point = { x: number; y: number };

/** Words the editor puts in new maps, in the viewer's language. */
export type MindMapLabels = { root: string; topic: (index: number) => string };

const labels = new WeakMap<BoardController, MindMapLabels>();

export function setMindMapLabels(
  c: BoardController,
  value: MindMapLabels,
): void {
  labels.set(c, value);
}

function labelsOf(c: BoardController): MindMapLabels {
  return labels.get(c) ?? { root: "", topic: () => "" };
}

/** The one selected element, when it is a mind map. */
export function selectedMindMap(c: BoardController): MindMapElement | null {
  const ids = c.state.selectedIds;
  if (ids.length !== 1 || !ids[0]) return null;
  const element = c.get(ids[0]);
  return element?.type === "mindmap" ? element : null;
}

/** The picked topic of a map: the stored pick when it still exists, else the root. */
export function activeNodeId(
  c: BoardController,
  map: MindMapElement | null = selectedMindMap(c),
): string | null {
  if (!map) return null;
  const picked = c.state.mindMapNodeId;
  if (picked && map.nodes.some((node) => node.id === picked)) return picked;
  return map.nodes[0]?.id ?? null;
}

/** Selects a map with one of its topics picked. */
export function pickNode(
  c: BoardController,
  mapId: string,
  nodeId: string | null,
  options: { edit?: boolean } = {},
): void {
  c.update((state) => ({
    ...setSelection({ ...state, editingGroupId: null }, [mapId]),
    mindMapNodeId: nodeId,
    mindMapEditing: Boolean(options.edit) && !c.readOnly,
    contextMenu: null,
  }));
}

/** The map refitted after a change, as the edit to write. */
export function refit(
  c: BoardController,
  map: MindMapElement,
  change: {
    nodes?: readonly MindMapNode[];
    mapStyle?: MindMapStyle;
    layout?: MindMapLayout;
  },
): MindMapElement {
  return updateElement(map, fitMindMap(map, change, { measure: measureText }), {
    userId: c.userId,
  });
}

/** Writes a change to a map (one undo step); false when refused. */
export function changeMindMap(
  c: BoardController,
  map: MindMapElement,
  change: {
    nodes?: readonly MindMapNode[];
    mapStyle?: MindMapStyle;
    layout?: MindMapLayout;
  },
): boolean {
  if (map.locked || !c.canWrite()) return false;
  return c.commit([refit(c, map, change)]);
}

/** A new map with a root and three topics, its root centred on `at`. */
export function newMindMap(
  c: BoardController,
  at: Point,
  options: { mapStyle?: MindMapStyle; layout?: MindMapLayout } = {},
): MindMapElement {
  const words = labelsOf(c);
  const rootId = newMindMapNodeId();
  const nodes: MindMapNode[] = [
    {
      id: rootId,
      parentId: null,
      text: words.root,
      collapsed: false,
      width: 0,
      height: 0,
    },
    ...[1, 2, 3].map((index) => ({
      id: newMindMapNodeId(),
      parentId: rootId,
      text: words.topic(index),
      collapsed: false,
      width: 0,
      height: 0,
    })),
  ];
  return mindMapFromNodes(c, nodes, at, options);
}

export function mindMapFromNodes(
  c: BoardController,
  nodes: readonly MindMapNode[],
  at: Point,
  options: { mapStyle?: MindMapStyle; layout?: MindMapLayout } = {},
): MindMapElement {
  const base = c.newElement("mindmap", {}) as MindMapElement;
  return createMindMap(
    nodes,
    at,
    {
      id: base.id,
      seed: base.seed,
      opacity: base.opacity,
      mapStyle: options.mapStyle ?? "canopy",
      layout: options.layout ?? "balanced",
    },
    { userId: c.userId, measure: measureText },
  );
}

/** The mind map tool: a click puts a new map there and edits its root. */
export function createMindMapAt(c: BoardController, at: Point): boolean {
  if (!c.canWrite()) return false;
  const map = newMindMap(c, at);
  if (!c.insert([map], { select: false })) return false;
  pickNode(c, map.id, map.nodes[0]?.id ?? null, { edit: true });
  return true;
}

// ----- keys -----------------------------------------------------------------

export type MindMapKeyInput = {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
};

const ARROWS: Record<string, MindMapDirection> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

/**
 * Keys of a selected mind map: Tab adds a child, Enter a sibling, Delete
 * removes the picked topic's branch, arrows move between topics, F2 edits,
 * Shift+Tab goes to the parent and Mod+. folds the branch. Returns true
 * when the key was used.
 */
export function mindMapKey(
  c: BoardController,
  input: MindMapKeyInput,
): boolean {
  const map = selectedMindMap(c);
  if (!map || c.state.mindMapEditing) return false;
  const nodeId = activeNodeId(c, map);
  if (!nodeId) return false;
  const mod = Boolean(input.ctrlKey || input.metaKey);
  const plain = !mod && !input.altKey;
  const direction = ARROWS[input.key];
  if (direction && plain && !input.shiftKey) {
    const next = mindMapNeighbour(map, nodeId, direction);
    if (next) pickNode(c, map.id, next);
    return true;
  }
  if (input.key === "Tab" && !mod && !input.altKey) {
    if (input.shiftKey) {
      const parent = map.nodes.find((node) => node.id === nodeId)?.parentId;
      if (parent) pickNode(c, map.id, parent);
      return true;
    }
    addTopic(c, map, nodeId, "child");
    return true;
  }
  if (input.key === "Enter" && plain && !input.shiftKey) {
    addTopic(c, map, nodeId, "sibling");
    return true;
  }
  if (input.key === "F2" && plain) {
    if (!map.locked && c.canWrite())
      pickNode(c, map.id, nodeId, { edit: true });
    return true;
  }
  if ((input.key === "Delete" || input.key === "Backspace") && plain) {
    // Deleting the root deletes the map: the board's own delete does that.
    if (nodeId === map.nodes[0]?.id) return false;
    removeTopic(c, map, nodeId);
    return true;
  }
  if (input.key === "." && mod && !input.altKey) {
    toggleTopic(c, map, nodeId);
    return true;
  }
  return false;
}

/** Adds a child or a sibling of a topic, picks it and edits its words. */
export function addTopic(
  c: BoardController,
  map: MindMapElement,
  nodeId: string,
  kind: "child" | "sibling",
): string | null {
  if (map.locked || !c.canWrite()) return null;
  const added =
    kind === "child"
      ? addMindMapChild(map.nodes, nodeId)
      : addMindMapSibling(map.nodes, nodeId);
  if (!added.id || !changeMindMap(c, map, { nodes: added.nodes })) return null;
  pickNode(c, map.id, added.id, { edit: true });
  freshTopics.set(c, added.id);
  return added.id;
}

// The topic the last Tab or Enter added, until its editor closes: Esc on it
// while it is still empty takes it away again rather than leave a blank.
const freshTopics = new WeakMap<BoardController, string>();

/** True once per added topic: whether `nodeId` is the one just added. */
export function takeFreshTopic(c: BoardController, nodeId: string): boolean {
  const fresh = freshTopics.get(c) === nodeId;
  if (fresh) freshTopics.delete(c);
  return fresh;
}

export function removeTopic(
  c: BoardController,
  map: MindMapElement,
  nodeId: string,
): boolean {
  const { nodes, focusId } = removeMindMapNode(map.nodes, nodeId);
  if (nodes.length === map.nodes.length) return false;
  if (!changeMindMap(c, map, { nodes })) return false;
  pickNode(c, map.id, focusId);
  return true;
}

export function toggleTopic(
  c: BoardController,
  map: MindMapElement,
  nodeId: string,
): boolean {
  const node = map.nodes.find((entry) => entry.id === nodeId);
  if (!node || !map.nodes.some((entry) => entry.parentId === nodeId)) {
    return false;
  }
  return changeMindMap(c, map, {
    nodes: setMindMapCollapsed(map.nodes, nodeId, !node.collapsed),
  });
}

/** Writes a topic's words; an unchanged text writes nothing. */
export function setTopicText(
  c: BoardController,
  map: MindMapElement,
  nodeId: string,
  text: string,
): MindMapElement | null {
  const nodes = setMindMapNodeText(map.nodes, nodeId, text);
  if (nodes.every((node, index) => node === map.nodes[index])) return null;
  return refit(c, map, { nodes });
}

// ----- pointer --------------------------------------------------------------

/** A pointer gesture the interaction layer hands its moves to. */
export type DelegateGesture = {
  move(point: Point): void;
  up(point: Point): void;
  cancel(): void;
};

/** What the overlay draws while a topic is dragged. */
export type MindMapDragState = {
  mapId: string;
  nodeId: string;
  point: Point;
  drop: MindMapDrop | null;
};

const drags = new WeakMap<BoardController, MindMapDragState>();

export function mindMapDrag(c: BoardController): MindMapDragState | null {
  return drags.get(c) ?? null;
}

/** Screen pixels a press may move before a topic starts to drag. */
const DRAG_THRESHOLD = 4;

/**
 * A press on a mind map with the select tool. Picks the topic under the
 * pointer; a collapse button folds or opens its branch. Pressing a topic
 * other than the root starts a gesture that drags it to another branch;
 * the root (and anything locked or read-only) returns null, so the usual
 * move gesture moves the whole map.
 */
export function mindMapPress(
  c: BoardController,
  map: MindMapElement,
  point: Point,
  tolerance: number,
): { handled: boolean; gesture: DelegateGesture | null } {
  const selected =
    c.state.selectedIds.length === 1 && c.state.selectedIds[0] === map.id;
  const hit = mindMapHitAt(map, point, tolerance, {
    toggles: selected && !c.readOnly,
  });
  if (!hit) return { handled: false, gesture: null };
  if (hit.part === "toggle") {
    if (c.readOnly || map.locked) return { handled: false, gesture: null };
    pickNode(c, map.id, hit.nodeId);
    toggleTopic(c, map, hit.nodeId);
    return { handled: true, gesture: null };
  }
  pickNode(c, map.id, hit.nodeId);
  const isRoot = hit.nodeId === map.nodes[0]?.id;
  if (isRoot || c.readOnly || map.locked) {
    return { handled: false, gesture: null };
  }
  const origin = point;
  let dragging = false;
  const zoom = () => c.state.viewport.zoom || 1;
  const finish = () => {
    drags.delete(c);
    c.requestRender(false);
  };
  return {
    handled: true,
    gesture: {
      move(at) {
        if (!dragging) {
          const moved = Math.hypot(at.x - origin.x, at.y - origin.y) * zoom();
          if (moved < DRAG_THRESHOLD) return;
          dragging = true;
        }
        const current = c.get(map.id);
        if (current?.type !== "mindmap") return;
        drags.set(c, {
          mapId: map.id,
          nodeId: hit.nodeId,
          point: at,
          drop: mindMapDropTarget(current, hit.nodeId, at),
        });
        c.requestRender(false);
      },
      up() {
        const state = drags.get(c);
        finish();
        if (!dragging || !state?.drop) return;
        const current = c.get(map.id);
        if (current?.type !== "mindmap") return;
        const nodes = applyMindMapDrop(current.nodes, hit.nodeId, state.drop);
        if (nodes) changeMindMap(c, current, { nodes });
        pickNode(c, map.id, hit.nodeId);
      },
      cancel: finish,
    },
  };
}

/** A double click on a map edits the topic under the pointer. */
export function mindMapDoubleClick(
  c: BoardController,
  map: MindMapElement,
  point: Point,
  tolerance: number,
): boolean {
  const hit = mindMapHitAt(map, point, tolerance);
  if (hit?.part !== "node") return false;
  pickNode(c, map.id, hit.nodeId, {
    edit: !c.readOnly && !map.locked,
  });
  return true;
}

// ----- outlines -------------------------------------------------------------

/**
 * Pasted text and a mind map: with a topic picked the text becomes topics
 * below it (an outline keeps its structure); with the mind map tool on, an
 * outline becomes a new map at the pointer. False when the paste is not
 * the mind map's, so the board pastes it as usual.
 */
export function pasteIntoMindMap(
  c: BoardController,
  text: string | null,
  at: Point | null,
): boolean {
  const value = text?.trim();
  if (!value || !c.canWrite(true)) return false;
  const map = selectedMindMap(c);
  if (map && !map.locked) {
    const nodeId = activeNodeId(c, map);
    if (!nodeId) return false;
    const items = parseOutline(value);
    if (items.length === 0) return false;
    const nodes = outlineUnderNode(map.nodes, nodeId, items);
    return changeMindMap(c, map, { nodes });
  }
  if (c.state.tool === "mindmap" && looksLikeOutline(value)) {
    return insertOutlineMap(c, value, at ?? viewportCentre(c)) !== null;
  }
  return false;
}

/** A new map from outline text, its root at `at`. */
export function insertOutlineMap(
  c: BoardController,
  text: string,
  at: Point,
): MindMapElement | null {
  const items = parseOutline(text);
  if (items.length === 0 || !c.canWrite()) return null;
  const map = mindMapFromNodes(
    c,
    outlineToMindMapNodes(items, labelsOf(c).root),
    at,
  );
  if (!c.insert([map], { select: false })) return null;
  pickNode(c, map.id, map.nodes[0]?.id ?? null);
  c.dispatchTool({ type: "created" });
  return map;
}

/** Elements whose words can become a mind map: notes and texts with lines. */
export function outlineSource(
  element: BoardElement | undefined,
): string | null {
  if (!element || element.locked) return null;
  const text =
    element.type === "text" ||
    element.type === "sticky" ||
    element.type === "note"
      ? element.text
      : null;
  return text && looksLikeOutline(text) ? text : null;
}

/** Replaces a note or text holding an outline with a mind map, in one step. */
export function turnIntoMindMap(
  c: BoardController,
  elementId: string,
): boolean {
  const element = c.get(elementId);
  const text = outlineSource(element);
  if (!element || !text || !c.canWrite()) return false;
  const nodes = outlineToMindMapNodes(parseOutline(text), labelsOf(c).root);
  const map = mindMapFromNodes(c, nodes, { x: 0, y: 0 });
  // The map's left edge (or centre) takes the place of the words.
  const centre = {
    x: element.x + element.width / 2,
    y: element.y + element.height / 2,
  };
  const placed = {
    ...map,
    x: centre.x - map.width / 2,
    y: centre.y - map.height / 2,
    order: element.order,
    frameId: element.frameId,
    groupIds: element.groupIds,
  };
  c.history.beginBatch();
  try {
    if (!c.remove([element.id])) return false;
    if (!c.commit([placed])) return false;
  } finally {
    c.history.commitBatch();
  }
  pickNode(c, placed.id, placed.nodes[0]?.id ?? null);
  return true;
}

function viewportCentre(c: BoardController): Point {
  const { viewport, width, height } = c.state;
  return {
    x: width / 2 / viewport.zoom - viewport.scrollX,
    y: height / 2 / viewport.zoom - viewport.scrollY,
  };
}

// ----- tasks ----------------------------------------------------------------

export type TopicDraft = {
  nodeId: string;
  title: string;
  /** Where the topic sits in the map, as context for the task. */
  description: string;
};

/**
 * Drafts for turning a topic (with `branch`, its whole branch) into tasks:
 * one per topic with words, in reading order. The root alone never becomes
 * a task when a branch is converted from it, only its topics.
 */
export function topicDrafts(
  map: MindMapElement,
  nodeId: string,
  branch: boolean,
): TopicDraft[] {
  const ids = branch ? mindMapSubtree(map.nodes, nodeId) : new Set([nodeId]);
  const rootId = map.nodes[0]?.id;
  const byId = new Map(map.nodes.map((node) => [node.id, node]));
  const order = readingOrder(map.nodes);
  return order
    .filter((id) => ids.has(id))
    .filter((id) => !(branch && id === rootId && ids.size > 1))
    .flatMap((id) => {
      const node = byId.get(id);
      const title = node?.text.replace(/\s+/g, " ").trim().slice(0, 500) ?? "";
      if (!node || !title) return [];
      const path = mindMapAncestors(map.nodes, id)
        .reverse()
        .map((entry) => entry.text.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(" › ");
      return [{ nodeId: id, title, description: path }];
    });
}

function readingOrder(nodes: readonly MindMapNode[]): string[] {
  const root = nodes[0];
  if (!root) return [];
  const children = new Map<string, MindMapNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }
  const order: string[] = [];
  const stack = [root];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const node = stack.pop() as MindMapNode;
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    order.push(node.id);
    const list = children.get(node.id) ?? [];
    for (let index = list.length - 1; index >= 0; index--) {
      stack.push(list[index] as MindMapNode);
    }
  }
  return order;
}

export const TASK_CARD_SIZE = { width: 260, height: 120, gap: 16 };

/**
 * Task cards for converted topics in a column right of the map, each
 * linking back to the map. The map itself keeps every topic.
 */
export function taskCardsBeside(
  c: BoardController,
  map: MindMapElement,
  taskIds: readonly string[],
): BoardElement[] {
  const x = map.x + map.width + 80;
  return taskIds.map((taskId, index) =>
    c.newElement("task", {
      taskId,
      x,
      y: map.y + index * (TASK_CARD_SIZE.height + TASK_CARD_SIZE.gap),
      width: TASK_CARD_SIZE.width,
      height: TASK_CARD_SIZE.height,
      link: `#element=${map.id}`,
      frameId: map.frameId,
    }),
  );
}

// ----- geometry for the chrome ----------------------------------------------

/** A topic's box in board units. */
export function topicBox(
  map: MindMapElement,
  nodeId: string,
): { x: number; y: number; width: number; height: number } | null {
  const box = mindMapGeometry(map).byId.get(nodeId);
  if (!box) return null;
  return {
    x: map.x + box.x,
    y: map.y + box.y,
    width: box.width,
    height: box.height,
  };
}

/** The topic (or branch) the next "Turn into tasks" converts. */
export type TopicTaskSource = {
  mapId: string;
  nodeId: string;
  branch: boolean;
};

const taskSources = new WeakMap<BoardController, TopicTaskSource>();

export function setTopicTaskSource(
  c: BoardController,
  source: TopicTaskSource | null,
): void {
  if (source) taskSources.set(c, source);
  else taskSources.delete(c);
}

export function topicTaskSource(c: BoardController): TopicTaskSource | null {
  return taskSources.get(c) ?? null;
}
