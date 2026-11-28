import { normalizeDocument } from "@margaya/editor-schema";
import { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import { afterEach, describe, expect, it } from "vitest";
import { turnBlockInto } from "@/components/editor/block-turn-into";
import {
  filterSlashCommands,
  SLASH_GROUP_ORDER,
  type SlashCommand,
} from "@/components/editor/use-slash-menu";
import { createPageEditorExtensions } from "./page-editor-extensions";
import {
  inTableCell,
  outsideTableCells,
  PAGE_SLASH_GROUPS,
  PAGE_WIDTH_ONLY_COMMANDS,
  pageSlashCommands,
  withPageGroups,
} from "./page-slash-commands";

const t = ((key: string, options?: { color?: string }) =>
  options?.color ? `${key}:${options.color}` : key) as unknown as TFunction;

function commands(): SlashCommand[] {
  return withPageGroups(
    pageSlashCommands(t, { onFile: () => {}, onPageLink: () => {} }),
  );
}

function byId(id: string): SlashCommand {
  for (const command of commands()) {
    if (command.id === id) return command;
    const child = command.children?.find((entry) => entry.id === id);
    if (child) return child;
  }
  throw new Error(`no command ${id}`);
}

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function mount(markdown: string): Editor {
  editor = new Editor({
    extensions: createPageEditorExtensions({
      placeholder: "",
      workspaceId: "w1",
      projectId: "p1",
      getMembers: () => [],
      getHighlighter: () => null,
      toShikiLanguage: (language) => language,
    }),
    content: markdown,
    contentType: "markdown",
  });
  return editor;
}

/** Types "/query" at the end of the first block and runs the command. */
function runSlash(active: Editor, id: string, query = "x") {
  const end = active.state.doc.child(0).nodeSize - 1;
  active.commands.insertContentAt(end, `/${query}`);
  const to = end + query.length + 1;
  active.commands.setTextSelection(to);
  byId(id).run(active, { from: end, to });
}

/** Feeds typed text through the input rules, as a keystroke would. */
function type(active: Editor, text: string) {
  for (const char of text) {
    const { from, to } = active.state.selection;
    const handled = active.view.someProp("handleTextInput", (handler) =>
      handler(active.view, from, to, char, () =>
        active.state.tr.insertText(char, from, to),
      ),
    );
    if (!handled) active.view.dispatch(active.state.tr.insertText(char));
  }
}

function json(active: Editor) {
  return normalizeDocument(active.getJSON());
}

describe("page slash menu structure", () => {
  it("lists the eleven page groups first, in order", () => {
    expect(PAGE_SLASH_GROUPS.map((group) => group.id)).toEqual([
      "basic",
      "ai",
      "list",
      "style",
      "align",
      "page",
      "content",
      "whiteboard",
      "date",
      "database",
      "actions",
    ]);
    expect(SLASH_GROUP_ORDER.slice(0, 11)).toEqual(
      PAGE_SLASH_GROUPS.map((group) => group.id),
    );
  });

  it("puts every command in a page group", () => {
    const ids = new Set<string>(PAGE_SLASH_GROUPS.map((group) => group.id));
    for (const command of commands()) expect(ids).toContain(command.group);
  });

  it("maps the task editor's groups onto the page's", () => {
    const mapped = withPageGroups([
      { id: "a", label: "A", group: "text", search: "", run: () => {} },
      { id: "b", label: "B", group: "lists", search: "", run: () => {} },
      { id: "c", label: "C", group: "insert", search: "", run: () => {} },
    ]);
    expect(mapped.map((command) => command.group)).toEqual([
      "basic",
      "list",
      "content",
    ]);
  });

  it("has the Basic, List, Style and Align contents", () => {
    const inGroup = (group: string) =>
      filterSlashCommands(commands(), "")
        .filter((command) => command.group === group)
        .map((command) => command.id);
    expect(inGroup("basic")).toEqual([
      "paragraph",
      "heading-1",
      "heading-2",
      "heading-3",
      "other-headings",
      "code-block",
      "blockquote",
      "divider",
      "callout",
    ]);
    expect(inGroup("list")).toEqual([
      "bullet-list",
      "ordered-list",
      "task-list",
      "toggle",
    ]);
    expect(inGroup("style")).toEqual([
      "bold",
      "italic",
      "underline",
      "strike",
      "inline-code",
      "text-color",
      "highlight",
    ]);
    expect(inGroup("align")).toEqual([
      "align-left",
      "align-center",
      "align-right",
    ]);
    expect(
      byId("other-headings").children?.map((command) => command.id),
    ).toEqual(["heading-4", "heading-5", "heading-6"]);
  });

  it("finds H5 by its alias and red text by name", () => {
    expect(filterSlashCommands(commands(), "h5")[0]?.id).toBe("heading-5");
    expect(filterSlashCommands(commands(), "red")[0]?.id).toBe(
      "text-color-red",
    );
  });
});

describe("page slash commands", () => {
  it.each([4, 5, 6])("turns the block into a heading %i", (level) => {
    const active = mount("Title");
    runSlash(active, `heading-${level}`);
    expect(json(active).content?.[0]).toEqual({
      type: "heading",
      attrs: { level },
      content: [{ type: "text", text: "Title" }],
    });
    expect(active.getMarkdown()).toBe(`${"#".repeat(level)} Title`);
  });

  it("wraps the block in a toggle", () => {
    const active = mount("Summary");
    runSlash(active, "toggle");
    expect(json(active).content?.[0]).toEqual({
      type: "toggleBlock",
      attrs: { open: true },
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Summary" }] },
      ],
    });
  });

  it("colours and highlights what is typed next", () => {
    const active = mount("A");
    runSlash(active, "text-color-red");
    active.commands.insertContent("b");
    runSlash(active, "highlight-yellow");
    active.commands.insertContent("c");
    expect(active.getMarkdown()).toBe(
      'A<margaya-color color="red">b<margaya-highlight color="yellow">c</margaya-highlight></margaya-color>',
    );
  });

  it("aligns the block and only offers alignment in text blocks", () => {
    const active = mount("Centre me");
    expect(byId("align-center").when?.(active)).toBe(true);
    runSlash(active, "align-center");
    expect(json(active).content?.[0]?.attrs).toEqual({ textAlign: "center" });
    runSlash(active, "align-left");
    expect(json(active).content?.[0]?.attrs).toBeUndefined();

    const code = mount("```\ncode\n```");
    code.commands.setTextSelection(2);
    expect(byId("align-center").when?.(code)).toBe(false);
  });

  it("toggles bold for what is typed next", () => {
    const active = mount("A");
    runSlash(active, "bold");
    active.commands.insertContent("b");
    expect(active.getMarkdown()).toBe("A**b**");
  });
});

describe("markdown shortcuts", () => {
  const cases: Array<[string, string]> = [
    ["# ", "heading"],
    ["#### ", "heading"],
    ["###### ", "heading"],
    ["> ", "blockquote"],
    ["- ", "bulletList"],
    ["1. ", "orderedList"],
    ["[] ", "taskList"],
    [">> ", "toggleBlock"],
    ["``` ", "codeBlock"],
    ["---", "horizontalRule"],
  ];

  it.each(cases)("%s makes a %s", (input, nodeType) => {
    const active = mount("");
    active.commands.setTextSelection(1);
    type(active, input);
    const types = json(active).content?.map((node) => node.type);
    expect(types).toContain(nodeType);
  });

  it("gives ###### an H6", () => {
    const active = mount("");
    active.commands.setTextSelection(1);
    type(active, "###### ");
    expect(json(active).content?.[0]?.attrs?.level).toBe(6);
  });
});

describe("turn into", () => {
  it("turns a paragraph into each kind and back, keeping the text", () => {
    const active = mount("Keep **this**");
    for (const kind of [
      "heading5",
      "bulletList",
      "taskList",
      "toggleBlock",
      "blockquote",
      "callout",
      "orderedList",
      "paragraph",
    ] as const) {
      expect(turnBlockInto(active, 1, kind)).toBe(true);
      expect(active.state.doc.textContent).toBe("Keep this");
    }
    expect(active.getMarkdown()).toBe("Keep **this**");
  });

  it("joins lines into a code block and splits them back", () => {
    const active = mount("- one\n- two");
    turnBlockInto(active, 1, "codeBlock");
    expect(json(active).content?.[0]?.type).toBe("codeBlock");
    expect(active.state.doc.textContent).toBe("one\ntwo");
    turnBlockInto(active, 1, "paragraph");
    expect(
      json(active).content?.map((node) => [node.type, node.content?.[0]?.text]),
    ).toEqual([
      ["paragraph", "one"],
      ["paragraph", "two"],
    ]);
  });

  it("leaves a table alone", () => {
    const active = mount("| a |\n| - |\n| b |");
    expect(turnBlockInto(active, 1, "paragraph")).toBe(false);
  });
});

describe("page-width blocks inside a table cell", () => {
  /** Puts the cursor at the end of the text `needle`. */
  function cursorAfter(active: Editor, needle: string) {
    let at = -1;
    active.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText && node.text?.includes(needle)) {
        at = pos + (node.text.indexOf(needle) + needle.length);
      }
    });
    active.commands.setTextSelection(at);
  }

  const visibleIds = (active: Editor, query = "") =>
    filterSlashCommands(outsideTableCells(commands()), query, active).map(
      (command) => command.id,
    );

  it("hides databases and nested tables in a cell, not outside it", () => {
    const active = mount("Intro\n\n| a | b |\n| - | - |\n| cell | d |");
    cursorAfter(active, "Intro");
    expect(inTableCell(active)).toBe(false);
    expect(visibleIds(active)).toEqual(
      expect.arrayContaining(["database-table", "database-kanban", "table"]),
    );

    cursorAfter(active, "cell");
    expect(inTableCell(active)).toBe(true);
    const inCell = visibleIds(active);
    for (const id of PAGE_WIDTH_ONLY_COMMANDS) {
      expect(inCell).not.toContain(id);
    }
    // Text-level items stay.
    expect(inCell).toEqual(expect.arrayContaining(["paragraph", "bold"]));
    // A query can't reach them either.
    expect(visibleIds(active, "database")).toEqual([]);
  });

  it("counts header cells as cells", () => {
    const active = mount("| head | b |\n| - | - |\n| c | d |");
    cursorAfter(active, "head");
    expect(inTableCell(active)).toBe(true);
  });

  it("keeps a command's own condition", () => {
    const active = mount("Intro");
    cursorAfter(active, "Intro");
    const [wrapped] = outsideTableCells([
      {
        id: "embed",
        label: "embed",
        group: "content",
        search: "",
        when: () => false,
        run: () => {},
      },
    ]);
    expect(wrapped?.when?.(active)).toBe(false);
  });
});
