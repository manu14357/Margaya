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
import { pickShape } from "./store";
import { EditorToolbar } from "./toolbar";
import type { ToolId } from "./tools";
import { EditorContext } from "./use-editor";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
  initReactI18next: { type: "3rdParty", init: vi.fn() },
}));

const controllers: BoardController[] = [];

function mount({
  readOnly = false,
  compact = false,
  theme = "light" as "light" | "dark",
} = {}) {
  window.localStorage.clear();
  const controller = new BoardController({
    doc: new Y.Doc(),
    awareness: null,
    readOnly,
    user: { id: "me", name: "Me", color: "#2563eb" },
    whiteboardId: "board-1",
    theme,
    imageUrl: (id) => id,
    isPublic: false,
  });
  controllers.push(controller);
  const onPick = vi.fn((tool: ToolId) =>
    controller.dispatchTool({ type: "pick", tool, readOnly }),
  );
  const onPickShape = vi.fn((shape: Parameters<typeof pickShape>[1]) =>
    controller.update((state) => pickShape(state, shape, readOnly)),
  );
  render(
    <EditorContext.Provider value={controller}>
      <EditorToolbar
        readOnly={readOnly}
        compact={compact}
        imagesEnabled
        tasksEnabled
        onPick={onPick}
        onPickShape={onPickShape}
        onToggleLock={() => controller.dispatchTool({ type: "toggleLock" })}
      />
    </EditorContext.Provider>,
  );
  return { controller, onPick, onPickShape };
}

afterEach(() => {
  cleanup();
  for (const controller of controllers.splice(0)) controller.dispose();
});

const dockIds = () =>
  Array.from(
    screen
      .getByTestId("whiteboard-dock")
      .querySelectorAll<HTMLElement>("[data-testid^='whiteboard-tool-']"),
  ).map((element) => element.dataset.testid?.replace("whiteboard-tool-", ""));

describe("tool dock", () => {
  it("lays out select, hand, note, pen, shape, connector, frame, text, media and mind map", () => {
    mount();
    expect(dockIds()).toEqual([
      "select",
      "hand",
      "note",
      "draw",
      "shape",
      "connector",
      "frame",
      "text",
      "media",
      "mindmap",
    ]);
    expect(screen.getByTestId("whiteboard-more-tools")).toBeInTheDocument();
    expect(screen.getByRole("toolbar")).toHaveAccessibleName(
      "whiteboardEditor:tools.label",
    );
  });

  it("wires each button to its tool, and shows the one in hand", () => {
    const { controller, onPick } = mount();
    fireEvent.click(screen.getByTestId("whiteboard-tool-note"));
    expect(onPick).toHaveBeenLastCalledWith("note");
    expect(controller.state.tool).toBe("note");
    expect(screen.getByTestId("whiteboard-tool-note")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByTestId("whiteboard-tool-media"));
    expect(onPick).toHaveBeenLastCalledWith("media");
    fireEvent.click(screen.getByTestId("whiteboard-tool-frame"));
    expect(controller.state.tool).toBe("frame");
    expect(screen.getByTestId("whiteboard-tool-frame")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("keeps only viewing tools on a read-only board", () => {
    mount({ readOnly: true });
    expect(dockIds()).toEqual(["select", "hand"]);
    // The laser pointer works for viewers too, from "More tools".
    fireEvent.click(screen.getByTestId("whiteboard-more-tools"));
    expect(screen.getByTestId("whiteboard-tool-laser")).toBeInTheDocument();
    expect(screen.queryByTestId("whiteboard-tool-lock")).toBeNull();
  });

  it("folds the rarer tools into More tools on a phone", () => {
    mount({ compact: true });
    expect(dockIds()).toEqual([
      "select",
      "hand",
      "draw",
      "note",
      "text",
      "shape",
      "connector",
    ]);
    fireEvent.click(screen.getByTestId("whiteboard-more-tools"));
    const menu = screen.getByRole("menu");
    for (const id of ["frame", "media", "mindmap", "task", "laser"])
      expect(
        within(menu).getByTestId(`whiteboard-tool-${id}`),
      ).toBeInTheDocument();
  });

  it("offers task cards, stickies and Keep tool active under More tools", () => {
    const { controller } = mount();
    fireEvent.click(screen.getByTestId("whiteboard-more-tools"));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByTestId("whiteboard-tool-task")).toBeTruthy();
    expect(within(menu).getByTestId("whiteboard-tool-sticky")).toBeTruthy();
    fireEvent.click(within(menu).getByTestId("whiteboard-tool-lock"));
    expect(controller.state.locked).toBe(true);
  });
});

describe("pen button", () => {
  it("shows the pen in hand in its ink, and a second press opens the pens", () => {
    const { controller } = mount();
    const pen = screen.getByTestId("whiteboard-tool-draw");
    expect(pen).toHaveAccessibleName("whiteboardEditor:pens.pen");
    fireEvent.click(pen);
    expect(controller.state.tool).toBe("draw");
    expect(screen.queryByTestId("whiteboard-pen-picker")).toBeNull();
    fireEvent.click(pen);
    const picker = screen.getByTestId("whiteboard-pen-picker");

    // The marker, then one of its colours and a width.
    fireEvent.click(
      within(picker).getByRole("button", {
        name: "whiteboardEditor:pens.marker",
      }),
    );
    expect(controller.state.penStyle).toBe("marker");
    fireEvent.click(
      within(picker).getByRole("button", {
        name: "whiteboardEditor:colors.red",
      }),
    );
    fireEvent.click(
      within(picker).getByRole("button", {
        name: "whiteboardEditor:panel.extraBold",
      }),
    );
    expect(controller.state.style).toMatchObject({
      markerColor: "#dc2626",
      markerWidth: 8,
    });
    // The pen keeps its own ink, and shapes their stroke.
    expect(controller.state.style.penColor).toBe("#1e1e1e");
    expect(controller.state.style.strokeColor).toBe("#1e1e1e");
    expect(pen).toHaveAccessibleName("whiteboardEditor:pens.marker");
    expect(screen.getByTestId("whiteboard-pen-ink")).toHaveStyle({
      backgroundColor: "#dc2626",
    });
    // New strokes get the marker's ink.
    expect(controller.newElement("draw", {})).toMatchObject({
      penStyle: "marker",
      strokeColor: "#dc2626",
      strokeWidth: 8,
    });
  });

  it("offers the highlighter's own inks and the eraser", () => {
    const { controller } = mount();
    fireEvent.click(screen.getByTestId("whiteboard-pen-options-trigger"));
    const picker = screen.getByTestId("whiteboard-pen-picker");
    fireEvent.click(
      within(picker).getByRole("button", {
        name: "whiteboardEditor:pens.highlighter",
      }),
    );
    expect(controller.state).toMatchObject({
      tool: "draw",
      penStyle: "highlighter",
    });
    // Highlighter inks are see-through brights; black is not one of them.
    expect(
      within(picker).queryByRole("button", {
        name: "whiteboardEditor:colors.black",
      }),
    ).toBeNull();
    fireEvent.click(
      within(picker).getByRole("button", {
        name: "whiteboardEditor:tools.eraser",
      }),
    );
    expect(controller.state.tool).toBe("eraser");
    expect(screen.getByTestId("whiteboard-eraser-options")).toBeTruthy();
    expect(screen.getByTestId("whiteboard-tool-draw")).toHaveAccessibleName(
      "whiteboardEditor:tools.eraser",
    );
  });

  it("lightens dark ink on a dark board", () => {
    mount({ theme: "dark" });
    const ink = screen.getByTestId("whiteboard-pen-ink");
    expect(ink.style.backgroundColor).not.toBe("rgb(30, 30, 30)");
  });

  it("shows each swatch as a dark board draws it", () => {
    mount({ theme: "dark" });
    fireEvent.click(screen.getByTestId("whiteboard-pen-options-trigger"));
    const black = within(screen.getByTestId("whiteboard-pen-picker")).getByRole(
      "button",
      { name: "whiteboardEditor:colors.black" },
    );
    // The dark ink is drawn light on a dark board, and so is its swatch.
    expect(black.style.backgroundColor).not.toBe("rgb(30, 30, 30)");
    expect(black.style.backgroundColor).not.toBe("");
  });
});

describe("shape button", () => {
  it("shows the last shape and draws it, clean or hand-drawn", () => {
    const { controller, onPickShape } = mount();
    act(() => {
      controller.update((state) => pickShape(state, "triangle", false));
    });
    const shape = screen.getByTestId("whiteboard-tool-shape");
    expect(shape).toHaveAccessibleName(
      "whiteboardEditor:shapes.names.triangle",
    );
    // A second press opens the library with the look of new shapes.
    fireEvent.click(shape);
    expect(screen.getByTestId("whiteboard-shape-picker")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "whiteboardEditor:shapes.lookClean" }),
    );
    expect(controller.state.style.sketch).toBe(0);
    expect(shape.querySelector("svg")?.hasAttribute("data-sketchy")).toBe(
      false,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "whiteboardEditor:shapes.lookSketchy",
      }),
    );
    expect(controller.state.style.sketch).toBe(1);
    expect(
      screen
        .getByTestId("whiteboard-shape-picker")
        .querySelector("svg[data-sketchy]"),
    ).toBeTruthy();
    // The background of new shapes.
    fireEvent.click(
      within(screen.getByTestId("whiteboard-shape-look")).getByRole("button", {
        name: "whiteboardEditor:colors.blue",
      }),
    );
    expect(controller.state.style.fillColor).toBe("#bfdbfe");
    fireEvent.click(
      screen.getByRole("button", {
        name: "whiteboardEditor:shapes.names.roundedRectangle",
      }),
    );
    expect(onPickShape).toHaveBeenLastCalledWith("roundedRectangle");
    expect(controller.state.tool).toBe("rectangle");
    expect(shape).toHaveAccessibleName(
      "whiteboardEditor:shapes.names.roundedRectangle",
    );
  });

  it("picks the last shape on a phone's first tap, and opens the library on the second", () => {
    const { controller, onPickShape } = mount({ compact: true });
    act(() => {
      controller.update((state) => pickShape(state, "ellipse", false));
      controller.dispatchTool({
        type: "pick",
        tool: "select",
        readOnly: false,
      });
    });
    const shape = screen.getByTestId("whiteboard-tool-shape");
    // No chevron on a phone; a corner mark says the button has options.
    expect(screen.queryByTestId("whiteboard-shape-picker-trigger")).toBeNull();
    expect(
      screen.getByTestId("whiteboard-shape-picker-trigger-mark"),
    ).toBeInTheDocument();
    expect(shape).toHaveAccessibleName("whiteboardEditor:tools.ellipse");
    fireEvent.click(shape);
    expect(onPickShape).toHaveBeenLastCalledWith("ellipse");
    expect(controller.state.tool).toBe("ellipse");
    expect(shape).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("whiteboard-shape-picker")).toBeNull();
    fireEvent.click(shape);
    expect(screen.getByTestId("whiteboard-shape-picker")).toBeTruthy();
    expect(controller.state.tool).toBe("ellipse");
  });
});

describe("connector button", () => {
  it("picks a frame size before drawing, from the frame button's options", () => {
    const { controller } = mount();
    const frame = screen.getByTestId("whiteboard-tool-frame");
    fireEvent.click(frame);
    expect(controller.state.tool).toBe("frame");
    fireEvent.click(frame);
    const picker = screen.getByTestId("whiteboard-frame-picker");
    expect(
      within(picker).getByTestId("whiteboard-frame-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(picker).getByTestId("whiteboard-frame-preset-wide"));
    expect(controller.state).toMatchObject({
      tool: "frame",
      framePreset: "wide",
    });
  });

  it("picks a frame size on a phone too, from More tools", async () => {
    const { controller } = mount({ compact: true });
    fireEvent.click(screen.getByTestId("whiteboard-more-tools"));
    const trigger = within(screen.getByRole("menu")).getByTestId(
      "whiteboard-tool-frame",
    );
    await act(async () => {
      fireEvent.click(trigger);
    });
    const picker = await screen.findByTestId("whiteboard-frame-picker");
    fireEvent.click(
      within(picker).getByTestId("whiteboard-frame-preset-mobile"),
    );
    expect(controller.state).toMatchObject({
      tool: "frame",
      framePreset: "mobile",
    });
  });

  it("draws the last connector, and its options pick the kind and line type", () => {
    const { controller } = mount();
    const connector = screen.getByTestId("whiteboard-tool-connector");
    expect(connector).toHaveAccessibleName("whiteboardEditor:tools.arrow");
    fireEvent.click(connector);
    expect(controller.state.tool).toBe("arrow");
    fireEvent.click(connector);
    const picker = screen.getByTestId("whiteboard-connector-picker");
    fireEvent.click(
      within(picker).getByRole("button", {
        name: "whiteboardEditor:panel.routingElbow",
      }),
    );
    expect(controller.state.style.routing).toBe("elbow");
    fireEvent.click(
      within(picker).getByRole("button", {
        name: "whiteboardEditor:tools.line",
      }),
    );
    expect(controller.state).toMatchObject({
      tool: "line",
      connectorTool: "line",
    });
    expect(connector).toHaveAccessibleName("whiteboardEditor:tools.line");
  });
});
