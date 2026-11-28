import { Editor } from "@tiptap/core";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import {
  activeTableAt,
  clearActiveTable,
  MargayaEditorTable,
} from "./table-tools";

const editors: Editor[] = [];

function makeEditor() {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      StarterKit,
      MargayaEditorTable,
      TableRow,
      TableHeader,
      TableCell,
    ],
    content:
      "<p>Before</p><table><tr><td><p>a</p></td><td><p>b</p></td></tr></table><p>After</p>",
  });
  editors.push(editor);
  return editor;
}

function putCursorInCell(editor: Editor) {
  let pos = -1;
  editor.state.doc.descendants((node, at) => {
    if (pos < 0 && node.type.name === "tableCell") pos = at + 2;
  });
  editor.commands.setTextSelection(pos);
}

const focusMeta = (editor: Editor, kind: "focus" | "blur", event?: object) =>
  editor.view.dispatch(editor.state.tr.setMeta(kind, { event }));

const wrapper = (editor: Editor) =>
  editor.view.dom.querySelector(".tableWrapper") as HTMLElement;

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.innerHTML = "";
});

describe("active table", () => {
  it("is the cursor's table only while the editor has focus", () => {
    const editor = makeEditor();
    putCursorInCell(editor);
    expect(activeTableAt(editor.state)).toBeNull();
    focusMeta(editor, "focus");
    expect(activeTableAt(editor.state)).not.toBeNull();
    expect(wrapper(editor).classList.contains("is-table-active")).toBe(true);
  });

  it("ends when focus moves into a control inside another block", () => {
    const editor = makeEditor();
    putCursorInCell(editor);
    focusMeta(editor, "focus");
    const inner = document.createElement("input");
    editor.view.dom.append(inner);
    focusMeta(editor, "blur", { relatedTarget: inner });
    expect(activeTableAt(editor.state)).toBeNull();
    expect(wrapper(editor).classList.contains("is-table-active")).toBe(false);
  });

  it("stays while focus is on the table toolbar", () => {
    const editor = makeEditor();
    putCursorInCell(editor);
    focusMeta(editor, "focus");
    const bar = document.createElement("div");
    bar.className = "margaya-tiptap-bubble";
    const button = document.createElement("button");
    bar.append(button);
    document.body.append(bar);
    focusMeta(editor, "blur", { relatedTarget: button });
    expect(activeTableAt(editor.state)).not.toBeNull();
    clearActiveTable(editor);
    expect(activeTableAt(editor.state)).toBeNull();
  });

  it("is none when the cursor is outside any table", () => {
    const editor = makeEditor();
    editor.commands.setTextSelection(2);
    focusMeta(editor, "focus");
    expect(activeTableAt(editor.state)).toBeNull();
  });
});
