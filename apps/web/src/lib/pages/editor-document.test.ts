import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { outlineFromDoc, outlineFromJson } from "./editor-document";

const schema = getSchema([StarterKit]);

function docWith(levels: number[]) {
  return schema.node(
    "doc",
    null,
    levels.map((level) =>
      schema.node("heading", { level }, schema.text(`Heading ${level}`)),
    ),
  );
}

describe("outlineFromDoc", () => {
  it("lists headings of every level, H1 to H6, in order", () => {
    const outline = outlineFromDoc(docWith([1, 2, 3, 4, 5, 6]));
    expect(outline.map((heading) => heading.level)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(outline.map((heading) => heading.text)).toEqual([
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Heading 4",
      "Heading 5",
      "Heading 6",
    ]);
  });

  it("skips empty headings", () => {
    const doc = schema.node("doc", null, [
      schema.node("heading", { level: 4 }),
      schema.node("heading", { level: 5 }, schema.text("Kept")),
    ]);
    expect(outlineFromDoc(doc)).toEqual([
      { level: 5, text: "Kept", pos: expect.any(Number) },
    ]);
  });
});

describe("outlineFromJson", () => {
  it("lists headings with the top-level block that holds each", () => {
    const outline = outlineFromJson({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Intro" }] },
        {
          type: "heading",
          attrs: { level: 1 },
          content: [
            { type: "text", text: "Plan " },
            { type: "text", text: "A" },
          ],
        },
        {
          type: "toggleBlock",
          content: [
            {
              type: "heading",
              attrs: { level: 6 },
              content: [{ type: "text", text: "Deep" }],
            },
          ],
        },
        { type: "heading", attrs: { level: 2 }, content: [] },
      ],
    });
    expect(outline).toEqual([
      { level: 1, text: "Plan A", pos: 0, block: 1 },
      { level: 6, text: "Deep", pos: 1, block: 2 },
    ]);
  });
});
