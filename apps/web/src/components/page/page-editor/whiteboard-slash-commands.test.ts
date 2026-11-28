import {
  createPageExtensions,
  jsonToMarkdown,
  type PageDocument,
} from "@margaya/editor-schema";
import { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { framesOf } from "./whiteboard-embed-picker";
import {
  insertWhiteboardEmbed,
  whiteboardSlashCommands,
} from "./whiteboard-slash-commands";

const t = ((key: string) => key) as unknown as TFunction;

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("whiteboard slash commands", () => {
  it("offers only what the caller may do, in the Whiteboard elements group", () => {
    expect(whiteboardSlashCommands(t, {})).toEqual([]);
    const embedOnly = whiteboardSlashCommands(t, { onEmbed: vi.fn() });
    expect(embedOnly.map((command) => command.id)).toEqual([
      "whiteboard-embed",
    ]);
    const both = whiteboardSlashCommands(t, {
      onEmbed: vi.fn(),
      onCreate: vi.fn(),
    });
    expect(both.map((command) => command.id)).toEqual([
      "whiteboard-embed",
      "whiteboard-new",
    ]);
    expect(both.every((command) => command.group === "whiteboard")).toBe(true);
  });

  it("runs the matching action with the slash range", () => {
    const onEmbed = vi.fn();
    const onCreate = vi.fn();
    const [embed, create] = whiteboardSlashCommands(t, { onEmbed, onCreate });
    const range = { from: 1, to: 4 };
    embed?.run({} as Editor, range);
    create?.run({} as Editor, range);
    expect(onEmbed).toHaveBeenCalledWith({}, range);
    expect(onCreate).toHaveBeenCalledWith({}, range);
  });

  it("replaces the slash text with an embed that round-trips to markdown", () => {
    editor = new Editor({
      extensions: createPageExtensions(),
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "/wb" }] },
        ],
      },
    });
    insertWhiteboardEmbed(
      editor,
      { from: 1, to: 4 },
      { whiteboardId: "wb1", frameId: "f1", title: "Sprint" },
    );
    const json = editor.getJSON() as PageDocument;
    expect(json.content?.[0]).toEqual({
      type: "whiteboardEmbed",
      attrs: { whiteboardId: "wb1", frameId: "f1", title: "Sprint" },
    });
    expect(jsonToMarkdown(json)).toContain(
      '<margaya-whiteboard id="wb1" frame="f1" title="Sprint" />',
    );
  });
});

describe("framesOf", () => {
  it("lists live frames in stacking order", () => {
    expect(
      framesOf([
        { id: "b", type: "frame", name: " Two ", order: "a2" },
        { id: "x", type: "rectangle", order: "a0" },
        { id: "a", type: "frame", name: "One", order: "a1" },
        { id: "gone", type: "frame", name: "Old", order: "a0", deleted: true },
        null,
      ]),
    ).toEqual([
      { id: "a", name: "One", order: "a1" },
      { id: "b", name: "Two", order: "a2" },
    ]);
  });
});
