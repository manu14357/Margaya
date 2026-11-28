import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import type { TFunction } from "i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageSlashCommands } from "@/components/page/page-editor/page-slash-commands";
import {
  pageAiSlashCommands,
  runSlashAi,
  slashAiSource,
} from "./page-ai-slash";

vi.mock("@/hooks/use-guest-locale", () => ({
  GUEST_LOCALES: [
    { code: "de-DE", nativeName: "Deutsch" },
    { code: "ja-JP", nativeName: "日本語" },
  ],
}));

const t = ((key: string, options?: Record<string, string>) =>
  options ? `${key}:${Object.values(options).join(",")}` : key) as TFunction;

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function editorWith(markdown: string) {
  const editor = new Editor({
    extensions: [StarterKit.configure({ trailingNode: false }), Markdown],
    content: markdown,
    contentType: "markdown",
  });
  editors.push(editor);
  return editor;
}

/** Puts the cursor right after `text` (its first occurrence). */
function cursorAfter(editor: Editor, text: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at >= 0 || !node.isText || !node.text) return;
    const index = node.text.indexOf(text);
    if (index >= 0) at = pos + index + text.length;
  });
  editor.commands.setTextSelection(at);
  return at;
}

describe("the AI slash group", () => {
  it("lists every action in the ai group, with tone and translate submenus", () => {
    const commands = pageAiSlashCommands(t, vi.fn());
    expect(commands.map((command) => command.id)).toEqual([
      "ai-write",
      "ai-continue",
      "ai-summarize",
      "ai-outline",
      "ai-todo",
      "ai-table",
      "ai-brainstorm",
      "ai-improve",
      "ai-fix",
      "ai-shorter",
      "ai-longer",
      "ai-explain",
      "ai-tone",
      "ai-translate",
    ]);
    expect(new Set(commands.map((command) => command.group))).toEqual(
      new Set(["ai"]),
    );
    const tone = commands.find((command) => command.id === "ai-tone");
    expect(tone?.children?.map((child) => child.id)).toEqual([
      "ai-tone-professional",
      "ai-tone-casual",
      "ai-tone-friendly",
      "ai-tone-confident",
    ]);
    const translate = commands.find((command) => command.id === "ai-translate");
    expect(translate?.children?.map((child) => child.label)).toEqual([
      "ai:writing.slash.translateTo:Deutsch",
      "ai:writing.slash.translateTo:日本語",
    ]);
  });

  it("is part of the page slash menu only when AI is available", () => {
    const actions = { onFile: vi.fn(), onPageLink: vi.fn() };
    const without = pageSlashCommands(t, actions);
    expect(without.some((command) => command.group === "ai")).toBe(false);
    const withAi = pageSlashCommands(t, { ...actions, onAi: vi.fn() });
    expect(withAi.filter((command) => command.group === "ai")).toHaveLength(14);
  });
});

describe("slash AI sources", () => {
  it("reads the page up to the cursor for continue writing", () => {
    const editor = editorWith("# Plan\n\nFirst part\n\nSecond part");
    const at = cursorAfter(editor, "First part");
    const source = slashAiSource(editor, "cursor");
    expect(source?.range).toEqual({ from: at, to: at });
    expect(source?.text).toContain("# Plan");
    expect(source?.text).toContain("First part");
    expect(source?.text).not.toContain("Second part");
  });

  it("reads the whole page for page actions, inserting at the cursor", () => {
    const editor = editorWith("Alpha\n\nBeta");
    const at = cursorAfter(editor, "Al");
    const source = slashAiSource(editor, "page");
    expect(source?.range).toEqual({ from: at, to: at });
    expect(source?.text).toContain("Alpha");
    expect(source?.text).toContain("Beta");
  });

  it("reads the current block, or the one above when it is empty", () => {
    const editor = editorWith("Alpha\n\nBeta");
    cursorAfter(editor, "Beta");
    const current = slashAiSource(editor, "block");
    expect(current?.text).toBe("Beta");
    expect(current && current.range.to > current.range.from).toBe(true);

    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: "paragraph",
    });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(slashAiSource(editor, "block")?.text).toBe("Beta");
  });

  it("finds nothing on an empty page", () => {
    const editor = editorWith("");
    expect(slashAiSource(editor, "page")).toBeNull();
    expect(slashAiSource(editor, "cursor")).toBeNull();
    expect(slashAiSource(editor, "block")).toBeNull();
  });
});

describe("running a slash AI action", () => {
  it("removes the slash query and starts on the block", () => {
    const editor = editorWith("Make this better /fix");
    const end = cursorAfter(editor, "/fix");
    const start = vi.fn();
    runSlashAi(
      editor,
      { from: end - 4, to: end },
      { action: "fix" },
      "block",
      start,
    );
    expect(editor.getMarkdown()).not.toContain("/fix");
    expect(start).toHaveBeenCalledWith(
      { action: "fix" },
      expect.objectContaining({ text: "Make this better" }),
    );
  });

  it("opens the free prompt when there is nothing to work from", () => {
    const editor = editorWith("/outline");
    const end = cursorAfter(editor, "/outline");
    const start = vi.fn();
    runSlashAi(
      editor,
      { from: end - 8, to: end },
      { action: "outline" },
      "page",
      start,
    );
    const cursor = editor.state.selection.from;
    expect(start).toHaveBeenCalledWith(
      { action: "write" },
      { range: { from: cursor, to: cursor }, text: "" },
    );
  });
});
