import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { insertBlockAt } from "./editor-ai-apply";

let editor: Editor | null = null;

function make(content: string) {
  editor = new Editor({
    extensions: [StarterKit.configure({ trailingNode: false }), Markdown],
    content,
  });
  return editor;
}

/** Position inside the first empty text block. */
function emptyBlockPos(e: Editor): number {
  let found = -1;
  e.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.content.size === 0) {
      found = pos + 1;
    }
  });
  return found;
}

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("insertBlockAt", () => {
  it("replaces an empty paragraph", () => {
    const e = make("<p>Intro</p><p></p>");
    expect(insertBlockAt(e, emptyBlockPos(e), "Generated")).toBe(true);
    expect(e.getHTML()).toBe("<p>Intro</p><p>Generated</p>");
  });

  it("drops the empty list item it was asked from", () => {
    const e = make("<ul><li><p>One</p></li><li><p></p></li></ul>");
    expect(insertBlockAt(e, emptyBlockPos(e), "Generated")).toBe(true);
    expect(e.getHTML()).toBe("<ul><li><p>One</p></li></ul><p>Generated</p>");
  });

  it("replaces a list whose only item is empty", () => {
    const e = make("<p>Intro</p><ul><li><p></p></li></ul>");
    expect(insertBlockAt(e, emptyBlockPos(e), "Generated")).toBe(true);
    expect(e.getHTML()).toBe("<p>Intro</p><p>Generated</p>");
  });

  it("keeps a filled list item and inserts after the list", () => {
    const e = make("<ul><li><p>One</p></li></ul>");
    expect(insertBlockAt(e, 4, "Generated")).toBe(true);
    expect(e.getHTML()).toBe("<ul><li><p>One</p></li></ul><p>Generated</p>");
  });
});
