import { readElements } from "@margaya/whiteboard";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { BoardController } from "./controller";
import {
  activeNodeId,
  mindMapFromNodes,
  mindMapKey,
  pickNode,
  selectedMindMap,
  setMindMapLabels,
} from "./mindmap";
import { MindMapNodeEditor } from "./mindmap-node-editor";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const controllers: BoardController[] = [];

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const controller of controllers.splice(0)) controller.dispose();
});

const node = (id: string, parentId: string | null, text = id) => ({
  id,
  parentId,
  text,
  collapsed: false,
  width: 0,
  height: 0,
});

function setup() {
  const doc = new Y.Doc();
  const c = new BoardController({
    doc,
    awareness: null,
    readOnly: false,
    user: { id: "me", name: "Me", color: "#2563eb" },
    whiteboardId: "b",
    theme: "light",
    imageUrl: (id) => id,
    isPublic: false,
  });
  c.callbacks = { notice: vi.fn() };
  setMindMapLabels(c, { root: "Central topic", topic: (i) => `Topic ${i}` });
  controllers.push(c);
  const map = mindMapFromNodes(
    c,
    [node("root", null, "Plan"), node("a", "root", "Goals")],
    { x: 0, y: 0 },
    { layout: "right" },
  );
  c.insert([map], { select: false });
  return { doc, c, mapId: map.id };
}

const topics = (c: BoardController) =>
  selectedMindMap(c)?.nodes.map((entry) => entry.id) ?? [];

describe("MindMapNodeEditor", () => {
  it("survives the double click's own focus change, then closes on blur", () => {
    vi.useFakeTimers();
    const { c, mapId } = setup();
    pickNode(c, mapId, "a", { edit: true });
    render(<MindMapNodeEditor controller={c} />);
    const field = screen.getByTestId("whiteboard-mindmap-editor");
    // The second press of the double click moves focus to the board.
    fireEvent.blur(field);
    expect(c.state.mindMapEditing).toBe(true);
    act(() => {
      vi.runAllTimers();
    });
    expect(document.activeElement).toBe(field);
    fireEvent.blur(field);
    expect(c.state.mindMapEditing).toBe(false);
  });

  it("hands focus back to the board on Enter, with the topic still picked", () => {
    const { c, mapId } = setup();
    const onKeyboardClose = vi.fn();
    pickNode(c, mapId, "a", { edit: true });
    render(
      <MindMapNodeEditor controller={c} onKeyboardClose={onKeyboardClose} />,
    );
    const field = screen.getByTestId("whiteboard-mindmap-editor");
    fireEvent.change(field, { target: { value: "Targets" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onKeyboardClose).toHaveBeenCalledTimes(1);
    expect(c.state.mindMapEditing).toBe(false);
    expect(activeNodeId(c)).toBe("a");
    expect(
      selectedMindMap(c)?.nodes.find((entry) => entry.id === "a")?.text,
    ).toBe("Targets");
  });

  it("takes a just-added topic away again on Esc while it is empty", () => {
    const { c, doc, mapId } = setup();
    pickNode(c, mapId, "a");
    mindMapKey(c, { key: "Enter" });
    expect(topics(c)).toHaveLength(3);
    render(<MindMapNodeEditor controller={c} onKeyboardClose={() => {}} />);
    fireEvent.keyDown(screen.getByTestId("whiteboard-mindmap-editor"), {
      key: "Escape",
    });
    expect(topics(c)).toEqual(["root", "a"]);
    expect(c.state.mindMapEditing).toBe(false);
    const stored = readElements(doc).find((element) => element.id === mapId);
    expect(stored?.type === "mindmap" && stored.nodes.length).toBe(2);
  });

  it("keeps a just-added topic that got words, and an old topic on Esc", () => {
    const { c, mapId } = setup();
    pickNode(c, mapId, "a");
    mindMapKey(c, { key: "Enter" });
    render(<MindMapNodeEditor controller={c} />);
    const field = screen.getByTestId("whiteboard-mindmap-editor");
    fireEvent.change(field, { target: { value: "Budget" } });
    // Escape that cancels an input method belongs to it, not to the editor.
    fireEvent.keyDown(field, { key: "Escape", keyCode: 229 });
    expect(field).toBeInTheDocument();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(topics(c)).toHaveLength(3);

    act(() => pickNode(c, mapId, "a", { edit: true }));
    const again = screen.getByTestId("whiteboard-mindmap-editor");
    fireEvent.change(again, { target: { value: "" } });
    fireEvent.keyDown(again, { key: "Escape" });
    expect(topics(c)).toContain("a");
  });
});
