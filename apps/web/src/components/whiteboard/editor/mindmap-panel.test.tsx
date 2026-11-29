import type { MindMapElement } from "@margaya/whiteboard";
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
import { mindMapFromNodes, pickNode, selectedMindMap } from "./mindmap";
import { withoutBranch } from "./mindmap-ai-body";
import { MindMapNodeEditor } from "./mindmap-node-editor";
import { MindMapSection, markdownFileName } from "./mindmap-panel";
import { EditorContext } from "./use-editor";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

const controllers: BoardController[] = [];

function mount(ui: (c: BoardController) => React.ReactNode) {
  const c = new BoardController({
    doc: new Y.Doc(),
    awareness: null,
    readOnly: false,
    user: { id: "me", name: "Me", color: "#2563eb" },
    whiteboardId: "board-1",
    theme: "light",
    imageUrl: (id) => id,
    isPublic: false,
  });
  controllers.push(c);
  const map = mindMapFromNodes(
    c,
    [
      {
        id: "root",
        parentId: null,
        text: "Plan",
        collapsed: false,
        width: 0,
        height: 0,
      },
      {
        id: "a",
        parentId: "root",
        text: "Goals",
        collapsed: false,
        width: 0,
        height: 0,
      },
    ],
    { x: 0, y: 0 },
  );
  c.insert([map], { select: false });
  pickNode(c, map.id, "a");
  render(<EditorContext.Provider value={c}>{ui(c)}</EditorContext.Provider>);
  return c;
}

afterEach(() => {
  cleanup();
  for (const controller of controllers.splice(0)) controller.dispose();
});

const current = (c: BoardController) => selectedMindMap(c) as MindMapElement;

describe("MindMapSection", () => {
  it("switches the style and layout of the selected map", () => {
    const c = mount(() => (
      <MindMapSection tasksEnabled={false} onTurnIntoTasks={vi.fn()} />
    ));
    fireEvent.click(
      screen.getByRole("button", {
        name: "whiteboardEditor:mindmap.styles.branches",
      }),
    );
    expect(current(c).mapStyle).toBe("branches");
    fireEvent.click(
      screen.getByRole("button", {
        name: "whiteboardEditor:mindmap.layouts.left",
      }),
    );
    expect(current(c).layout).toBe("left");
  });

  it("adds a subtopic to the picked topic and offers it as a task", () => {
    const onTurnIntoTasks = vi.fn();
    const c = mount(() => (
      <MindMapSection tasksEnabled onTurnIntoTasks={onTurnIntoTasks} />
    ));
    fireEvent.click(
      screen.getByRole("button", { name: /whiteboardEditor:mindmap.addChild/ }),
    );
    expect(
      current(c).nodes.filter((node) => node.parentId === "a"),
    ).toHaveLength(1);
    act(() => pickNode(c, current(c).id, "a"));
    fireEvent.click(
      screen.getByRole("button", {
        name: /whiteboardEditor:mindmap.branchToTasks/,
      }),
    );
    expect(onTurnIntoTasks).toHaveBeenCalledOnce();
  });
});

describe("MindMapNodeEditor", () => {
  it("edits the picked topic and writes it in one undo step", () => {
    const c = mount((controller) => (
      <MindMapNodeEditor controller={controller} />
    ));
    act(() => pickNode(c, current(c).id, "a", { edit: true }));
    const field = screen.getByTestId("whiteboard-mindmap-editor");
    expect(field).toHaveValue("Goals");
    fireEvent.change(field, { target: { value: "Goals for Q1" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(current(c).nodes.find((node) => node.id === "a")?.text).toBe(
      "Goals for Q1",
    );
    expect(c.state.mindMapEditing).toBe(false);
    act(() => c.undo());
    const map = c.scene.elements.find((element) => element.type === "mindmap");
    expect(
      (map as MindMapElement).nodes.find((node) => node.id === "a")?.text,
    ).toBe("Goals");
  });

  it("adds a child topic with Tab and keeps editing", () => {
    const c = mount((controller) => (
      <MindMapNodeEditor controller={controller} />
    ));
    act(() => pickNode(c, current(c).id, "a", { edit: true }));
    fireEvent.keyDown(screen.getByTestId("whiteboard-mindmap-editor"), {
      key: "Tab",
    });
    expect(
      current(c).nodes.filter((node) => node.parentId === "a"),
    ).toHaveLength(1);
    expect(c.state.mindMapEditing).toBe(true);
  });
});

describe("helpers", () => {
  it("names the Markdown file after the root", () => {
    expect(markdownFileName("Launch: Q1/Q2 <plan>", "mind-map")).toBe(
      "Launch Q1 Q2 plan.md",
    );
    expect(markdownFileName("  ", "mind-map")).toBe("mind-map.md");
  });

  it("removes a proposed topic with its subtopics", () => {
    const topics = [
      { text: "Root", depth: 0 },
      { text: "A", depth: 1 },
      { text: "A1", depth: 2 },
      { text: "B", depth: 1 },
    ];
    expect(withoutBranch(topics, 1).map((topic) => topic.text)).toEqual([
      "Root",
      "B",
    ]);
  });
});
