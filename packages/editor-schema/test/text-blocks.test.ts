import { describe, expect, it } from "vitest";
import {
  jsonToMarkdown,
  jsonToPlainText,
  jsonToYDoc,
  markdownToJson,
  normalizeDocument,
  pageSchema,
  yDocToJson,
} from "../src/index";

function expectStable(markdown: string) {
  expect(jsonToMarkdown(markdownToJson(markdown))).toBe(markdown);
}

function text(value: string, marks?: Array<Record<string, unknown>>) {
  return marks
    ? { type: "text", text: value, marks }
    : { type: "text", text: value };
}

describe("headings 1-6", () => {
  it.each([1, 2, 3, 4, 5, 6])("reads and writes an H%i", (level) => {
    const markdown = `${"#".repeat(level)} Title`;
    expect(markdownToJson(markdown).content?.[0]).toEqual({
      type: "heading",
      attrs: { level },
      content: [text("Title")],
    });
    expectStable(markdown);
  });

  it("clamps a heading level outside 1-6", () => {
    const doc = normalizeDocument({
      type: "doc",
      content: [{ type: "heading", attrs: { level: 9 }, content: [text("x")] }],
    });
    expect(doc.content?.[0]?.attrs?.level).toBe(1);
  });
});

describe("text alignment", () => {
  it("writes an aligned block with a comment above it and reads it back", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 2, textAlign: "center" },
          content: [text("Centred")],
        },
        {
          type: "paragraph",
          attrs: { textAlign: "right" },
          content: [text("Right "), text("bold", [{ type: "bold" }])],
        },
        { type: "paragraph", content: [text("Left")] },
      ],
    };
    const markdown = jsonToMarkdown(doc);
    expect(markdown).toBe(
      [
        "<!-- margaya-align: center -->",
        "## Centred",
        "",
        "<!-- margaya-align: right -->",
        "Right **bold**",
        "",
        "Left",
      ].join("\n"),
    );
    const json = markdownToJson(markdown);
    expect(json.content?.map((node) => node.attrs?.textAlign ?? null)).toEqual([
      "center",
      "right",
      null,
    ]);
    expect(json.content?.[1]?.content).toEqual([
      text("Right "),
      text("bold", [{ type: "bold" }]),
    ]);
    expectStable(markdown);
  });

  it("aligns only the block right below the comment", () => {
    const json = markdownToJson(
      "<!-- margaya-align: center -->\n# One\nTwo\n\nThree",
    );
    expect(
      json.content?.map((node) => [node.type, node.attrs?.textAlign ?? null]),
    ).toEqual([
      ["heading", "center"],
      ["paragraph", null],
      ["paragraph", null],
    ]);
  });

  it("drops unknown alignments", () => {
    const doc = normalizeDocument({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "justify" },
          content: [text("x")],
        },
      ],
    });
    expect(doc.content?.[0]?.attrs?.textAlign ?? null).toBeNull();
    expect(
      markdownToJson("<!-- margaya-align: justify -->\nx").content?.[0]?.attrs
        ?.textAlign ?? null,
    ).toBeNull();
  });

  it("keeps alignment inside callouts and toggles", () => {
    expectStable("> [!NOTE]\n> <!-- margaya-align: center -->\n> item");
    const markdown =
      "<details open>\n<summary>S</summary>\n\n<!-- margaya-align: right -->\nchild\n\n</details>";
    expectStable(markdown);
    expect(
      markdownToJson(markdown).content?.[0]?.content?.[1]?.attrs?.textAlign,
    ).toBe("right");
  });

  it("writes a list item's text without the comment", () => {
    const markdown = jsonToMarkdown({
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  attrs: { textAlign: "center" },
                  content: [text("item")],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(markdown).toBe("- item");
  });
});

describe("text colour and highlight", () => {
  it("round-trips coloured and highlighted text through custom tags", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            text("plain "),
            text("red", [{ type: "textColor", attrs: { color: "red" } }]),
            text(" and "),
            text("marked", [
              { type: "bold" },
              { type: "highlight", attrs: { color: "yellow" } },
            ]),
          ],
        },
      ],
    };
    const markdown = jsonToMarkdown(doc);
    expect(markdown).toContain(
      '<margaya-color color="red">red</margaya-color>',
    );
    expect(markdown).toContain('<margaya-highlight color="yellow">');
    const json = markdownToJson(markdown);
    expect(json).toEqual(normalizeDocument(doc));
    expectStable(markdown);
  });

  it("reads markdown inside a colour tag", () => {
    const json = markdownToJson(
      '<margaya-color color="blue">a **b**</margaya-color>',
    );
    expect(json.content?.[0]?.content).toEqual([
      text("a ", [{ type: "textColor", attrs: { color: "blue" } }]),
      text("b", [
        { type: "bold" },
        { type: "textColor", attrs: { color: "blue" } },
      ]),
    ]);
  });

  it("keeps the text of an unknown colour, without the mark", () => {
    const json = markdownToJson(
      '<margaya-color color="hotpink">x</margaya-color> y',
    );
    expect(json.content?.[0]?.content).toEqual([text("x y")]);
    const doc = normalizeDocument({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            text("x", [{ type: "highlight", attrs: { color: "url(evil)" } }]),
          ],
        },
      ],
    });
    expect(doc.content?.[0]?.content).toEqual([text("x")]);
  });

  it("never shows a stray colour tag as text", () => {
    const json = markdownToJson('a <margaya-color color="red">b');
    expect(jsonToPlainText(json)).toBe("a b");
  });
});

describe("toggle block", () => {
  const doc = {
    type: "doc",
    content: [
      {
        type: "toggleBlock",
        attrs: { open: false },
        content: [
          {
            type: "paragraph",
            content: [text("Sum "), text("mary", [{ type: "italic" }])],
          },
          { type: "paragraph", content: [text("Inside")] },
          {
            type: "bulletList",
            content: [
              {
                type: "listItem",
                content: [{ type: "paragraph", content: [text("one")] }],
              },
            ],
          },
          {
            type: "toggleBlock",
            attrs: { open: true },
            content: [
              { type: "paragraph", content: [text("Nested")] },
              { type: "paragraph", content: [text("Deep")] },
            ],
          },
        ],
      },
      { type: "paragraph", content: [text("After")] },
    ],
  };

  it("writes a details element and reads it back", () => {
    const markdown = jsonToMarkdown(doc);
    expect(markdown).toBe(
      [
        "<details>",
        "<summary>Sum *mary*</summary>",
        "",
        "Inside",
        "",
        "- one",
        "",
        "<details open>",
        "<summary>Nested</summary>",
        "",
        "Deep",
        "",
        "</details>",
        "",
        "</details>",
        "",
        "After",
      ].join("\n"),
    );
    expect(markdownToJson(markdown)).toEqual(normalizeDocument(doc));
    expectStable(markdown);
  });

  it("writes a toggle with only a summary", () => {
    expectStable("<details open>\n<summary>Only</summary>\n</details>");
    const json = markdownToJson(
      "<details open>\n<summary>Only</summary>\n</details>",
    );
    expect(json.content?.[0]).toEqual({
      type: "toggleBlock",
      attrs: { open: true },
      content: [{ type: "paragraph", content: [text("Only")] }],
    });
  });

  it("leaves an unclosed details element to the parser", () => {
    const json = markdownToJson("<details>\n<summary>x</summary>\n\nbody");
    expect(json.content?.some((node) => node.type === "toggleBlock")).toBe(
      false,
    );
  });

  it("survives a Yjs round trip and counts in the plain text", () => {
    const normalized = normalizeDocument(doc);
    expect(yDocToJson(jsonToYDoc(normalized))).toEqual(normalized);
    expect(jsonToPlainText(normalized)).toBe(
      "Sum mary\nInside\none\nNested\nDeep\nAfter",
    );
  });

  it("requires a summary paragraph first", () => {
    expect(pageSchema().nodes.toggleBlock?.spec.content).toBe(
      "paragraph block*",
    );
  });
});
