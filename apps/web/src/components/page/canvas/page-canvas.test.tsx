import { jsonToYDoc } from "@margaya/editor-schema";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jumpToBlock } from "./jump-to-block";
import { editorBox } from "./note-box";
import PageViewSwitch from "./page-view-switch";
import { pageNoteOf, useLivePageNote } from "./use-live-page-note";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const doc = () =>
  jsonToYDoc({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "Plan" }],
      },
      { type: "paragraph", content: [{ type: "text", text: "First step" }] },
    ],
  });

describe("live page note", () => {
  it("reads the page's document as note blocks", () => {
    const note = pageNoteOf(doc());
    expect(note.blocks.map((block) => block.type)).toEqual([
      "heading",
      "paragraph",
    ]);
    expect(note.sources).toEqual([0, 1]);
  });

  it("follows edits to the document after they settle", () => {
    vi.useFakeTimers();
    const ydoc = doc();
    const { result } = renderHook(() => useLivePageNote(ydoc, true));
    expect(result.current?.blocks).toHaveLength(2);
    act(() => {
      const fragment = ydoc.getXmlFragment("default");
      fragment.delete(1, 1);
    });
    expect(result.current?.blocks).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current?.blocks).toHaveLength(1);
  });

  it("has nothing without a document", () => {
    const { result } = renderHook(() => useLivePageNote(null, true));
    expect(result.current).toBeNull();
  });
});

describe("page note editor box", () => {
  const bounds = { width: 1000, height: 800 };

  it("sits over the note", () => {
    expect(
      editorBox({ x: 100, y: 80, width: 500, height: 600 }, bounds),
    ).toEqual({ left: 100, top: 80, width: 500, maxHeight: 600 });
  });

  it("stays inside the canvas and keeps a usable width", () => {
    const box = editorBox({ x: 900, y: -300, width: 80, height: 50 }, bounds);
    expect(box.width).toBe(360);
    expect(box.left).toBe(1000 - 360 - 8);
    expect(box.top).toBe(8);
    expect(box.maxHeight).toBeGreaterThanOrEqual(200);
    const wide = editorBox(
      { x: -50, y: 10, width: 5000, height: 5000 },
      bounds,
    );
    expect(wide.left).toBe(8);
    expect(wide.width).toBe(1000 - 16);
    expect(wide.maxHeight).toBe(800 - 10 - 8);
  });
});

describe("page view switch", () => {
  it("shows the current view and switches", () => {
    const onChange = vi.fn();
    render(<PageViewSwitch view="page" onChange={onChange} />);
    const canvas = screen.getByRole("button", { name: "pages:canvas.canvas" });
    expect(
      screen.getByRole("button", { name: "pages:canvas.page" }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(canvas);
    expect(onChange).toHaveBeenCalledWith("canvas");
  });
});

describe("jump to block", () => {
  // jsdom has no layout; the editor scrolls the cursor into view.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  Element.prototype.scrollIntoView ??= () => {};

  it("puts the caret in the block and focuses the editor", () => {
    const element = document.createElement("div");
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [StarterKit],
      content: "<p>One</p><h2>Two</h2>",
    });
    expect(jumpToBlock(editor, 1)).toBe(true);
    expect(editor.state.selection.$from.parent.textContent).toBe("Two");
    expect(editor.view.hasFocus()).toBe(true);
    editor.destroy();
    element.remove();
  });
});
