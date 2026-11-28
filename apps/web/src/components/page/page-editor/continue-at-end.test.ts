import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import { continueWritingAtEnd } from "./continue-at-end";
import { createPageEditorExtensions } from "./page-editor-extensions";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function mount(content: JSONContent[]) {
  const element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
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

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const bookmark: JSONContent = {
  type: "bookmarkCard",
  attrs: { url: "https://example.com/", title: "Example" },
};

describe("continueWritingAtEnd", () => {
  it("adds a paragraph after a card that ends the page and puts the cursor in it", () => {
    const active = mount([paragraph("Intro"), bookmark]);
    expect(continueWritingAtEnd(active)).toBe(true);

    const last = active.state.doc.lastChild;
    expect(active.state.doc.childCount).toBe(3);
    expect(last?.type.name).toBe("paragraph");
    expect(last?.content.size).toBe(0);
    expect(active.state.selection.$from.parent).toBe(last);

    // Typing now continues the page.
    active.commands.insertContent("More");
    expect(active.state.doc.lastChild?.textContent).toBe("More");
  });

  it("only moves the cursor when the page already ends in a paragraph", () => {
    const active = mount([bookmark, paragraph("Last line")]);
    continueWritingAtEnd(active);
    expect(active.state.doc.childCount).toBe(2);
    expect(active.state.selection.$from.parent.textContent).toBe("Last line");
    expect(active.state.selection.$from.parentOffset).toBe(9);
  });

  it("does nothing in a read-only editor", () => {
    const active = mount([paragraph("Intro"), bookmark]);
    active.setEditable(false);
    expect(continueWritingAtEnd(active)).toBe(false);
    expect(active.state.doc.childCount).toBe(2);
  });
});
