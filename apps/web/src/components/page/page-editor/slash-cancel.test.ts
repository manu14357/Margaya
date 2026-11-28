import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { dropSlashQuery } from "./slash-cancel";

const editors: Editor[] = [];

function editorWith(html: string) {
  const editor = new Editor({ extensions: [StarterKit], content: html });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

describe("dropSlashQuery", () => {
  it("removes the /query a cancelled picker leaves behind", () => {
    const editor = editorWith("<p>Hello /link</p>");
    // "Hello " is 1..7, "/link" 7..12.
    expect(dropSlashQuery(editor, { from: 7, to: 12 }, false)).toBe(true);
    expect(editor.getText()).toBe("Hello ");
  });

  it("leaves text alone once the range holds something else", () => {
    const editor = editorWith("<p>Hello world</p>");
    expect(dropSlashQuery(editor, { from: 7, to: 12 }, false)).toBe(false);
    expect(editor.getText()).toBe("Hello world");
  });

  it("ignores a range past the end of a shorter document", () => {
    const editor = editorWith("<p>Hi</p>");
    expect(dropSlashQuery(editor, { from: 7, to: 12 }, true)).toBe(false);
    expect(editor.getText()).toBe("Hi");
  });

  it("does nothing without an editor", () => {
    expect(dropSlashQuery(null, { from: 1, to: 2 }, true)).toBe(false);
  });
});
