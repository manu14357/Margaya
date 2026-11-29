import {
  type BoardElement,
  createElement,
  type ElementType,
  readElement,
  writeElements,
} from "@margaya/whiteboard";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { BoardController } from "./controller";
import { type PanelActions, PropertiesPanel } from "./properties-panel";
import { EditorContext } from "./use-editor";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const controllers: BoardController[] = [];

afterEach(() => {
  cleanup();
  for (const controller of controllers.splice(0)) controller.dispose();
});

const el = (type: ElementType, props: Record<string, unknown> = {}) =>
  createElement(type, props as never) as BoardElement;

function renderPanel(select: BoardElement[]) {
  const doc = new Y.Doc();
  writeElements(doc, select, "seed");
  const controller = new BoardController({
    doc,
    awareness: null,
    readOnly: false,
    user: { id: "me", name: "Me", color: "#2563eb" },
    whiteboardId: "b",
    theme: "light",
    imageUrl: (id) => id,
    isPublic: false,
  });
  controller.callbacks = { notice: vi.fn() };
  controllers.push(controller);
  act(() => controller.select(select.map((element) => element.id)));
  const actions: PanelActions = {
    onTurnIntoTasks: vi.fn(),
    onMakeDependency: vi.fn(),
    dependencyExists: false,
    onRemoveDependency: vi.fn(),
    onEditLink: vi.fn(),
    onEditText: vi.fn(),
    tasksEnabled: false,
    onDownloadFile: vi.fn(),
    onOpenLink: vi.fn(),
  };
  render(
    <EditorContext.Provider value={controller}>
      <PropertiesPanel actions={actions} />
    </EditorContext.Provider>,
  );
  return { controller, doc, actions };
}

const sections = () =>
  Array.from(document.querySelectorAll("legend")).map(
    (legend) => legend.textContent ?? "",
  );

describe("note sections", () => {
  it("offers a note its colour, text style, corners and shadow", () => {
    renderPanel([el("note", { rich: [] })]);
    const shown = sections();
    for (const section of [
      "whiteboardEditor:note.color",
      "whiteboardEditor:panel.textColor",
      "whiteboardEditor:panel.font",
      "whiteboardEditor:panel.fontSize",
      "whiteboardEditor:panel.align",
      "whiteboardEditor:panel.corners",
      "whiteboardEditor:note.shadow",
    ])
      expect(shown).toContain(section);
    expect(shown).not.toContain("whiteboardEditor:panel.stickyColor");
  });

  it("changes the card colour and the shadow", () => {
    const note = el("note", { rich: [] });
    const { doc } = renderPanel([note]);
    act(() => {
      const section = screen.getByText("whiteboardEditor:note.color", {
        selector: "legend",
      }).parentElement as HTMLElement;
      fireEvent.click(
        within(section).getByRole("button", {
          name: "whiteboardEditor:colors.blue",
        }),
      );
    });
    act(() => {
      fireEvent.click(screen.getByTestId("whiteboard-note-shadow-float"));
    });
    expect(readElement(doc, note.id)).toMatchObject({
      fillColor: "#bae6fd",
      shadow: "float",
    });
  });
});

describe("frame size", () => {
  it("resizes a frame to a preset and to a typed size", () => {
    const frame = el("frame", { width: 480, height: 320 });
    const { doc } = renderPanel([frame]);
    const select = screen.getByTestId("whiteboard-frame-preset");
    expect(select).toHaveValue("custom");
    act(() => {
      fireEvent.change(select, { target: { value: "wide" } });
    });
    expect(readElement(doc, frame.id)).toMatchObject({
      x: frame.x,
      y: frame.y,
      width: 1280,
      height: 720,
    });
    const width = screen.getByTestId("whiteboard-frame-width");
    act(() => {
      fireEvent.change(width, { target: { value: "5" } });
      fireEvent.blur(width);
    });
    // Too small a size is clamped.
    expect(readElement(doc, frame.id)).toMatchObject({ width: 40 });
  });
});

describe("file and link cards", () => {
  it("downloads a file card's file", () => {
    const file = el("attachment", {
      assetId: "asset1",
      name: "Plan.pdf",
      mimeType: "application/pdf",
      size: 2048,
    });
    const { actions } = renderPanel([file]);
    expect(screen.getByText("Plan.pdf")).toBeInTheDocument();
    expect(screen.getByText("2 KB · PDF")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("whiteboard-attachment-download"));
    expect(actions.onDownloadFile).toHaveBeenCalledWith(
      expect.objectContaining({ id: file.id }),
    );
  });

  it("edits a link card and opens it", () => {
    const card = el("bookmark", {
      url: "https://example.com",
      title: "Example",
      description: "Old words",
    });
    const { doc, actions } = renderPanel([card]);
    const url = screen.getByTestId("whiteboard-bookmark-url");
    act(() => {
      fireEvent.change(url, { target: { value: "javascript:alert(1)" } });
      fireEvent.blur(url);
    });
    expect(
      screen.getByText("whiteboardEditor:media.invalid"),
    ).toBeInTheDocument();
    expect(readElement(doc, card.id)).toMatchObject({
      url: "https://example.com",
    });
    act(() => {
      fireEvent.change(url, { target: { value: "margaya.dev/docs" } });
      fireEvent.blur(url);
    });
    expect(readElement(doc, card.id)).toMatchObject({
      url: "https://margaya.dev/docs",
      description: "",
    });
    fireEvent.click(screen.getByTestId("whiteboard-bookmark-open"));
    expect(actions.onOpenLink).toHaveBeenCalledWith("https://margaya.dev/docs");
  });
});
