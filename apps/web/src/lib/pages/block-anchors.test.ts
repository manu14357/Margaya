import { applyJsonToYDoc } from "@margaya/editor-schema";
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { createPageEditorExtensions } from "@/components/page/page-editor/page-editor-extensions";
import {
  BLOCK_ANCHOR_MAP,
  blockHash,
  blockIdFromHash,
  ensureBlockAnchor,
  resolveBlockAnchor,
  revealBlockAnchor,
} from "./block-anchors";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function liveEditor(doc: Y.Doc) {
  const element = document.createElement("div");
  document.body.append(element);
  return new Editor({
    element,
    extensions: createPageEditorExtensions({
      placeholder: "",
      workspaceId: "w1",
      projectId: "p1",
      getMembers: () => [],
      getHighlighter: () => null,
      toShikiLanguage: (language) => language,
      collaboration: {
        doc,
        provider: { awareness: new Awareness(doc) },
        user: { id: "u1", color: "blue" },
        resolveName: () => "",
      },
    }),
  });
}

function paragraph(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

/** The position of the top-level block whose text is `text`. */
function blockPos(active: Editor, text: string): number {
  let found = -1;
  active.state.doc.forEach((node, offset) => {
    if (node.textContent === text) found = offset;
  });
  return found;
}

describe("block hashes", () => {
  it("reads only well-formed anchor ids", () => {
    expect(blockIdFromHash("#block-abc123")).toBe("abc123");
    expect(blockIdFromHash("block-abc123")).toBe("abc123");
    expect(blockIdFromHash(blockHash("zz99zz"))).toBe("zz99zz");
    expect(blockIdFromHash("#comment-abc123")).toBeNull();
    expect(blockIdFromHash("#block-<x>")).toBeNull();
  });
});

describe("block anchors", () => {
  it("follow their block through edits and are reused", () => {
    const doc = new Y.Doc();
    applyJsonToYDoc(doc, {
      type: "doc",
      content: [paragraph("One"), paragraph("Two"), paragraph("Three")],
    });
    editor = liveEditor(doc);

    const id = ensureBlockAnchor(editor, blockPos(editor, "Two") + 1);
    expect(id).toMatch(/^[a-z0-9]{8}$/);
    expect(doc.getMap(BLOCK_ANCHOR_MAP).size).toBe(1);
    expect(resolveBlockAnchor(editor.state, id as string)).toBe(
      blockPos(editor, "Two"),
    );

    // A block added above moves "Two"; the anchor moves with it.
    editor.commands.insertContentAt(0, paragraph("Zero"));
    expect(resolveBlockAnchor(editor.state, id as string)).toBe(
      blockPos(editor, "Two"),
    );
    expect(ensureBlockAnchor(editor, blockPos(editor, "Two") + 2)).toBe(id);
    expect(doc.getMap(BLOCK_ANCHOR_MAP).size).toBe(1);
  });

  it("scrolls to and flashes the anchored block", () => {
    const doc = new Y.Doc();
    applyJsonToYDoc(doc, {
      type: "doc",
      content: [paragraph("One"), paragraph("Two")],
    });
    editor = liveEditor(doc);
    const id = ensureBlockAnchor(editor, blockPos(editor, "Two") + 1) ?? "";
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    expect(revealBlockAnchor(editor, id)).toBe(true);
    const dom = editor.view.nodeDOM(blockPos(editor, "Two")) as HTMLElement;
    expect(dom.classList.contains("margaya-block-flash")).toBe(true);
    expect(scrollIntoView).toHaveBeenCalledOnce();
    // The selection follows, so the toolbar shows the linked block's style.
    expect(editor.state.selection.$from.parent.textContent).toBe("Two");
    expect(revealBlockAnchor(editor, "unknown1")).toBe(false);
  });

  it("does nothing outside a live editor", () => {
    editor = new Editor({
      extensions: createPageEditorExtensions({
        placeholder: "",
        workspaceId: "w1",
        projectId: "p1",
        getMembers: () => [],
        getHighlighter: () => null,
        toShikiLanguage: (language) => language,
      }),
      content: { type: "doc", content: [paragraph("One")] },
    });
    expect(ensureBlockAnchor(editor, 1)).toBeNull();
  });
});
