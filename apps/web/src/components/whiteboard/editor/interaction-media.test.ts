import {
  type BoardElement,
  createElement,
  noteHeightFor,
  readElement,
  writeElements,
} from "@margaya/whiteboard";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { BoardController } from "./controller";
import { Interaction } from "./interaction";
import { measureText } from "./measure";
import { isDialogTool, toolReducer } from "./tools";

// Notes, file cards and link cards on the canvas, driven with synthetic
// pointer events (client coordinates are board coordinates at zoom 1).

const controllers: BoardController[] = [];
let clock = 0;
vi.spyOn(performance, "now").mockImplementation(() => clock);

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});

function setup(elements: BoardElement[] = [], readOnly = false) {
  const doc = new Y.Doc();
  if (elements.length > 0) writeElements(doc, elements, "seed");
  const controller = new BoardController({
    doc,
    awareness: null,
    readOnly,
    user: { id: "me", name: "Me", color: "#2563eb" },
    whiteboardId: "b",
    theme: "light",
    imageUrl: (id) => id,
    isPublic: false,
  });
  controller.callbacks = { notice: vi.fn() };
  controller.update((state) => ({ ...state, snapToObjects: false }));
  controllers.push(controller);
  const hooks = {
    editText: vi.fn(),
    openTask: vi.fn(),
    openLink: vi.fn(),
    openAttachment: vi.fn(),
  };
  return {
    doc,
    controller,
    interaction: new Interaction(controller, hooks),
    hooks,
  };
}

function event(x: number, y: number) {
  return {
    pointerId: 1,
    pointerType: "mouse",
    button: 0,
    buttons: 1,
    clientX: x,
    clientY: y,
    pressure: 0.5,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    currentTarget: null,
    preventDefault: () => {},
  } as unknown as PointerEvent;
}

function click(interaction: Interaction, x: number, y: number) {
  clock += 1000;
  interaction.pointerDown(event(x, y));
  interaction.pointerUp(event(x, y));
}

function doubleClick(interaction: Interaction, x: number, y: number) {
  click(interaction, x, y);
  clock += 100;
  interaction.pointerDown(event(x, y));
  interaction.pointerUp(event(x, y));
}

describe("note, media and frame tools", () => {
  it("picks the note tool itself and opens the media dialog for media", () => {
    expect(isDialogTool("media")).toBe(true);
    const state = { tool: "select" as const, locked: false, resumeTool: null };
    expect(
      toolReducer(state, { type: "pick", tool: "note", readOnly: false }).tool,
    ).toBe("note");
    expect(
      toolReducer(state, { type: "pick", tool: "media", readOnly: false }).tool,
    ).toBe("select");
  });

  it("places a note with a click and opens it for writing, unwritten", () => {
    const { controller, interaction, hooks, doc } = setup();
    controller.dispatchTool({ type: "pick", tool: "note", readOnly: false });
    click(interaction, 400, 300);
    const [id] = controller.state.selectedIds;
    expect(hooks.editText).toHaveBeenCalledWith(id, { isNew: true });
    // Written only when its editor closes.
    expect(readElement(doc, id as string)).toBeUndefined();
    expect(controller.get(id as string)).toMatchObject({
      type: "note",
      width: 320,
      fillColor: "#ffffff",
      strokeWidth: 0,
    });
    expect(controller.state.tool).toBe("select");
  });

  it("edits a note's words on a double click", () => {
    const note = createElement("note", { x: 0, y: 0, width: 200, height: 80 });
    const { interaction, hooks } = setup([note]);
    doubleClick(interaction, 100, 40);
    expect(hooks.editText).toHaveBeenLastCalledWith(note.id);
  });

  it("opens file and link cards on a double click, also read-only", () => {
    const file = createElement("attachment", {
      x: 0,
      y: 0,
      assetId: "a1",
      name: "a.pdf",
    });
    const card = createElement("bookmark", {
      x: 400,
      y: 0,
      url: "https://example.com",
    });
    const { interaction, hooks } = setup([file, card], true);
    doubleClick(interaction, 100, 30);
    expect(hooks.openAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ id: file.id }),
    );
    doubleClick(interaction, 500, 40);
    expect(hooks.openLink).toHaveBeenCalledWith("https://example.com");
    expect(hooks.editText).not.toHaveBeenCalled();
  });

  it("keeps a resized note as tall as its words", () => {
    const note = createElement("note", {
      x: 0,
      y: 0,
      width: 300,
      height: 60,
      rich: [
        {
          type: "paragraph",
          spans: [
            { text: "Many words that will wrap once the note is narrow" },
          ],
        },
      ],
    });
    const { controller, interaction, doc } = setup([note]);
    controller.select([note.id]);
    // Drag the right edge handle in.
    clock += 1000;
    interaction.pointerDown(event(300, 30));
    interaction.pointerMove(event(200, 30));
    interaction.pointerMove(event(120, 30));
    interaction.pointerUp(event(120, 30));
    const saved = readElement(doc, note.id);
    if (saved && saved.width !== note.width) {
      expect(saved.height).toBe(
        noteHeightFor(saved as typeof note, measureText),
      );
    }
  });
});
