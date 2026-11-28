import { Editor, type JSONContent } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SlashCommand } from "@/components/editor/use-slash-menu";
import { createPageEditorExtensions } from "./page-editor-extensions";
import {
  type PageInsertActions,
  pageInsertSlashCommands,
} from "./page-insert-slash-commands";

const t = ((key: string) => key) as unknown as Parameters<
  typeof pageInsertSlashCommands
>[0];

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
  vi.useRealTimers();
});

function setup(content: JSONContent[]) {
  editor = new Editor({
    element: document.createElement("div"),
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
  const actions: PageInsertActions = {
    onNewSubpage: vi.fn(),
    onTaskLink: vi.fn(),
    onImage: vi.fn(),
    onBookmark: vi.fn(),
    onEmbed: vi.fn(),
    onCopyBlockLink: vi.fn(),
  };
  const commands = pageInsertSlashCommands(t, actions);
  const command = (id: string) =>
    commands.find((candidate) => candidate.id === id) as SlashCommand;
  return { editor, actions, command };
}

function paragraph(text: string): JSONContent {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

/**
 * The range of `/query` at the end of the first block named `text`, with
 * the cursor after it (where typing the slash command left it).
 */
function slashRange(active: Editor, text: string) {
  let range = { from: 0, to: 0 };
  active.state.doc.forEach((node, offset) => {
    if (node.textContent !== text) return;
    const slash = text.indexOf("/");
    range = { from: offset + 1 + slash, to: offset + 1 + text.length };
  });
  active.commands.setTextSelection(range.to);
  return range;
}

describe("page insert slash commands", () => {
  it("puts every command in its brief group", () => {
    const { command } = setup([paragraph("x")]);
    expect(command("new-subpage").group).toBe("page");
    expect(command("task-link").group).toBe("page");
    for (const id of ["image", "bookmark", "embed", "equation", "mermaid"]) {
      expect(command(id).group).toBe("content");
    }
    for (const id of ["date-today", "date-pick"]) {
      expect(command(id).group).toBe("date");
    }
    for (const id of ["move-up", "duplicate", "copy-block-link"]) {
      expect(command(id).group).toBe("actions");
    }
  });

  it("inserts today, tomorrow and yesterday as date chips", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 27, 9));
    const { editor: active, command } = setup([paragraph("Due /tomorrow")]);
    command("date-tomorrow").run(active, slashRange(active, "Due /tomorrow"));
    expect(active.getJSON().content?.[0]?.content).toEqual([
      { type: "text", text: "Due " },
      { type: "dateChip", attrs: { date: "2026-11-28" } },
      { type: "text", text: " " },
    ]);
    expect(active.getMarkdown()).toBe(
      'Due <margaya-date date="2026-11-28"></margaya-date> ',
    );
  });

  it("turns the slash line into an equation or a diagram", () => {
    const { editor: active, command } = setup([
      paragraph("/equation"),
      paragraph("/mermaid"),
    ]);
    command("equation").run(active, slashRange(active, "/equation"));
    command("mermaid").run(active, slashRange(active, "/mermaid"));
    const types = active.getJSON().content?.map((node) => node.type);
    expect(types).toEqual(["mathBlock", "codeBlock"]);
    expect(active.getJSON().content?.[1]?.attrs?.language).toBe("mermaid");
  });

  it("selects the new diagram's sample so typing replaces it", () => {
    const { editor: active, command } = setup([
      paragraph("Intro"),
      paragraph("/mermaid"),
    ]);
    command("mermaid").run(active, slashRange(active, "/mermaid"));
    const { from, to } = active.state.selection;
    expect(active.state.doc.textBetween(from, to)).toContain("graph TD");
    expect(active.state.selection.$from.parent.type.name).toBe("codeBlock");
    active.commands.insertContent("graph LR");
    expect(active.state.doc.child(1).textContent).toBe("graph LR");
  });

  it("moves, duplicates and deletes the slash's block", () => {
    const { editor: active, command } = setup([
      paragraph("A"),
      paragraph("B /down"),
      paragraph("C"),
    ]);
    command("move-down").run(active, slashRange(active, "B /down"));
    const texts = () =>
      active
        .getJSON()
        .content?.map((node: JSONContent) => node.content?.[0]?.text ?? "");
    expect(texts()).toEqual(["A", "C", "B "]);

    active.commands.insertContentAt(active.state.doc.content.size - 1, "/dup");
    command("duplicate").run(active, slashRange(active, "B /dup"));
    expect(texts()).toEqual(["A", "C", "B ", "B "]);

    active.commands.insertContentAt(2, "/x");
    command("delete-block").run(active, slashRange(active, "A/x"));
    expect(texts()).toEqual(["C", "B ", "B "]);
  });

  it("hands links, media and block links to the editor's actions", () => {
    const { editor: active, actions, command } = setup([paragraph("/b")]);
    const range = slashRange(active, "/b");
    command("bookmark").run(active, range);
    expect(actions.onBookmark).toHaveBeenCalledWith(active);
    expect(active.state.doc.textContent).toBe("");
    command("copy-block-link").run(active, { from: 1, to: 1 });
    expect(actions.onCopyBlockLink).toHaveBeenCalledWith(active, 1);
    command("task-link").run(active, { from: 1, to: 1 });
    expect(actions.onTaskLink).toHaveBeenCalled();
  });
});
