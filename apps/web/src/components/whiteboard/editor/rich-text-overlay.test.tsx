import {
  type BoardElement,
  createElement,
  type NoteElement,
  readElement,
  richFragment,
  type TextElement,
  writeElements,
} from "@margaya/whiteboard";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import * as Y from "yjs";
import { useStore } from "zustand";
import { BoardController } from "./controller";
import { MindMapNodeEditor } from "./mindmap-node-editor";
import { barPosition, linkTarget, RichTextOverlay } from "./rich-text-overlay";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const controllers: BoardController[] = [];

// Opening the editor may write to the board, which must not happen while
// React renders. React says so once per component, in whichever test comes
// first, so every test here checks.
let errors: MockInstance<typeof console.error>;
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  for (const controller of controllers.splice(0)) controller.dispose();
  const said = errors.mock.calls.map((call) => String(call[0]));
  errors.mockRestore();
  expect(said).toEqual([]);
});

function open(element: BoardElement, isNew = false) {
  const doc = new Y.Doc();
  if (!isNew) writeElements(doc, [element], "seed");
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
  controllers.push(controller);
  const onDone = vi.fn();
  // As on the board: the press that opens the editor also selects the
  // element, and the other parts read the same state.
  function Board() {
    const editing = useStore(controller.store, (state) => state.editingTextId);
    return (
      <>
        {editing && (
          <RichTextOverlay
            controller={controller}
            elementId={editing}
            isNew={isNew}
            onDone={onDone}
          />
        )}
        <MindMapNodeEditor controller={controller} />
      </>
    );
  }
  render(<Board />);
  act(() => {
    if (isNew) controller.setPreview([element], { live: false });
    controller.update((state) => ({
      ...state,
      selectedIds: [element.id],
      editingTextId: element.id,
    }));
  });
  const dom = screen.getByTestId("whiteboard-rich-editor") as HTMLElement & {
    editor: Editor;
  };
  return { controller, doc, onDone, dom, editor: dom.editor };
}

const close = (dom: HTMLElement) =>
  act(() => {
    fireEvent.keyDown(dom, { key: "Escape" });
  });

describe("RichTextOverlay", () => {
  it("formats an older plain text and writes its plain copy too", () => {
    const text = createElement("text", { text: "Hello", autoSize: true });
    const { doc, dom, editor, onDone } = open(text);
    expect(editor.getText()).toBe("Hello");
    act(() => {
      editor.chain().selectAll().toggleBold().run();
    });
    close(dom);
    expect(onDone).toHaveBeenCalled();
    const saved = readElement(doc, text.id) as TextElement;
    expect(saved.rich).toEqual([
      { type: "paragraph", spans: [{ text: "Hello", marks: ["bold"] }] },
    ]);
    expect(saved.text).toBe("Hello");
    expect(saved.width).toBeGreaterThan(1);
  });

  it("writes a new note with its blocks and fits its height", () => {
    const note = createElement("note", { width: 320, height: 96 });
    const { doc, dom, editor } = open(note, true);
    act(() => {
      editor.commands.setContent({
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 1 },
            content: [{ type: "text", text: "Plan" }],
          },
          {
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: true },
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Draft" }],
                  },
                ],
              },
            ],
          },
        ],
      });
    });
    close(dom);
    const saved = readElement(doc, note.id) as NoteElement;
    expect(saved.rich).toEqual([
      { type: "heading", level: 1, spans: [{ text: "Plan" }] },
      { type: "todo", checked: true, spans: [{ text: "Draft" }] },
    ]);
    expect(saved.text).toBe("Plan\nDraft");
    expect(saved.height).toBeGreaterThan(80);
  });

  it("moves plain text to formatted words when it is opened", () => {
    const { controller, editor } = open(
      createElement("text", { text: "Hello" }),
    );
    expect(editor.getText()).toBe("Hello");
    expect((controller.scene.elements[0] as TextElement).rich).not.toBeNull();
  });

  it("keeps editing while an input method handles Escape", () => {
    const { dom, onDone } = open(createElement("text", { text: "Hello" }));
    act(() => {
      fireEvent.keyDown(dom, { key: "Escape", isComposing: true });
      fireEvent.keyDown(dom, { key: "Escape", keyCode: 229 });
    });
    expect(onDone).not.toHaveBeenCalled();
    close(dom);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("drops a new note left empty, and removes text emptied", () => {
    const note = createElement("note", {});
    const first = open(note, true);
    close(first.dom);
    expect(readElement(first.doc, note.id)).toBeUndefined();
    cleanup();
    const text = createElement("text", { text: "Bye" });
    const second = open(text);
    act(() => {
      second.editor.commands.clearContent();
    });
    close(second.dom);
    expect(readElement(second.doc, text.id)?.deleted).toBe(true);
  });

  it("turns the block into another type from the bar", () => {
    const note = createElement("note", {
      rich: [{ type: "paragraph", spans: [{ text: "Item" }] }],
    });
    const { dom, editor, doc } = open(note);
    act(() => {
      editor.commands.focus("end");
    });
    act(() => {
      fireEvent.change(screen.getByTestId("whiteboard-rich-block"), {
        target: { value: "numbered" },
      });
    });
    expect(editor.isActive("orderedList")).toBe(true);
    close(dom);
    expect((readElement(doc, note.id) as NoteElement).rich).toEqual([
      { type: "numbered", spans: [{ text: "Item" }] },
    ]);
  });

  it("types into the shared words, merging with a collaborator", () => {
    const note = createElement("note", {
      rich: [
        { type: "paragraph", spans: [{ text: "Mine" }] },
        { type: "paragraph", spans: [{ text: "Theirs" }] },
      ],
    });
    const { dom, editor, doc, controller } = open(note);
    // A collaborator edits the second block while this editor is open.
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const theirs = richFragment(other, note.id) as Y.XmlFragment;
    act(() => {
      ((theirs.get(1) as Y.XmlElement).get(0) as Y.XmlText).insert(6, "!");
      Y.applyUpdate(
        doc,
        Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)),
      );
    });
    expect(editor.getText()).toContain("Theirs!");
    act(() => {
      editor.commands.insertContentAt(5, " own");
    });
    // Each keystroke is on the board at once, before the editor closes.
    expect((readElement(doc, note.id) as NoteElement).text).toBe(
      "Mine own\nTheirs!",
    );
    close(dom);
    expect((readElement(doc, note.id) as NoteElement).text).toBe(
      "Mine own\nTheirs!",
    );
    // One undo step takes back this person's typing only.
    act(() => controller.undo());
    expect((readElement(doc, note.id) as NoteElement).text).toBe(
      "Mine\nTheirs!",
    );
    act(() => controller.redo());
    expect((readElement(doc, note.id) as NoteElement).text).toBe(
      "Mine own\nTheirs!",
    );
  });

  it("undoes only its own letters when two people type in one line", () => {
    const note = createElement("note", {
      rich: [{ type: "paragraph", spans: [{ text: "Hello world" }] }],
    });
    const { dom, editor, doc, controller } = open(note);
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const theirs = richFragment(other, note.id) as Y.XmlFragment;
    act(() => {
      // Typed into the same paragraph at once: each keeps their letters.
      editor.commands.insertContentAt(12, " A");
      ((theirs.get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, "B ");
      Y.applyUpdate(
        doc,
        Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)),
      );
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, "A");
    });
    close(dom);
    expect((readElement(doc, note.id) as NoteElement).text).toBe(
      "B Hello world AA",
    );
    act(() => controller.undo());
    expect((readElement(doc, note.id) as NoteElement).text).toBe(
      "B Hello world",
    );
  });

  it("moves a note saved whole into shared words when it is opened", () => {
    const note = createElement("note", {
      rich: [{ type: "paragraph", spans: [{ text: "Old" }] }],
    });
    const doc = new Y.Doc();
    // The shape of boards saved before shared words existed.
    doc.getMap("elements").set(note.id, note);
    expect(richFragment(doc, note.id)).toBeNull();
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
    controllers.push(controller);
    expect(controller.richFragmentFor(note.id)).not.toBeNull();
    expect((readElement(doc, note.id) as NoteElement).text).toBe("Old");
    expect(readElement(doc, note.id)?.version).toBe(note.version);
  });

  it("accepts web and mail links only", () => {
    expect(linkTarget("example.com")).toBe("https://example.com");
    expect(linkTarget("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(linkTarget("javascript:alert(1)")).toBeNull();
    expect(linkTarget("#element=abc")).toBeNull();
    expect(linkTarget("  ")).toBeNull();
  });

  it("keeps the formatting bar on a narrow board", () => {
    // Over the words when it fits.
    expect(barPosition(100, 300, 1200)).toBe(100);
    // Moved left so its right edge stays on a phone-wide board.
    expect(barPosition(120, 360, 390)).toBe(26);
    // Never past the left edge, even for words scrolled off to the left.
    expect(barPosition(-80, 200, 390)).toBe(4);
    expect(barPosition(120, 420, 390)).toBe(4);
  });
});
