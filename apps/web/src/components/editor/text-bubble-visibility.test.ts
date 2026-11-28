import { Editor, type JSONContent } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";
import { createPageEditorExtensions } from "@/components/page/page-editor/page-editor-extensions";
import { hasFormattableSelection } from "./text-bubble-visibility";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function mount(content: JSONContent[]) {
  editor = new Editor({
    extensions: createPageEditorExtensions({
      placeholder: "",
      workspaceId: "w1",
      projectId: "p1",
      getMembers: () => [],
      getHighlighter: () => null,
      toShikiLanguage: (language) => language,
    }),
    content: { type: "doc", content },
  });
  return editor;
}

function visible(active: Editor) {
  const { from, to } = active.state.selection;
  return hasFormattableSelection(active.state, from, to);
}

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

describe("hasFormattableSelection", () => {
  it("shows for selected text and not for a caret", () => {
    const active = mount([paragraph("Hello world")]);
    active.commands.setTextSelection({ from: 1, to: 6 });
    expect(visible(active)).toBe(true);
    active.commands.setTextSelection(3);
    expect(visible(active)).toBe(false);
  });

  it("hides for a selected card or equation", () => {
    const active = mount([
      paragraph("Intro"),
      { type: "bookmarkCard", attrs: { url: "https://example.com/" } },
      { type: "mathBlock", attrs: { latex: "x^2" } },
    ]);
    const cardPos = active.state.doc.child(0).nodeSize;
    const mathPos = cardPos + active.state.doc.child(1).nodeSize;
    for (const pos of [cardPos, mathPos]) {
      active.view.dispatch(
        active.state.tr.setSelection(
          NodeSelection.create(active.state.doc, pos),
        ),
      );
      expect(visible(active)).toBe(false);
    }
  });

  it("hides for a range that holds no text, only blocks", () => {
    const active = mount([
      { type: "bookmarkCard", attrs: { url: "https://example.com/" } },
      { type: "paragraph" },
    ]);
    const { doc } = active.state;
    active.view.dispatch(
      active.state.tr.setSelection(
        TextSelection.create(doc, 0, doc.content.size - 1),
      ),
    );
    expect(visible(active)).toBe(false);
  });
});
