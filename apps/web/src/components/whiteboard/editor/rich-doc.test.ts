import type { RichBlock } from "@margaya/whiteboard";
import { describe, expect, it } from "vitest";
import { docToRich, richToDoc } from "./rich-doc";

const blocks: RichBlock[] = [
  { type: "heading", level: 3, spans: [{ text: "Plan" }] },
  {
    type: "paragraph",
    spans: [
      { text: "Read " },
      { text: "this", marks: ["bold", "underline"] },
      { text: " link", link: "https://example.com" },
      { text: "\nnext line" },
    ],
  },
  { type: "bulleted", spans: [{ text: "one" }] },
  { type: "bulleted", indent: 1, spans: [{ text: "one.a" }] },
  { type: "numbered", indent: 2, spans: [{ text: "deep" }] },
  { type: "bulleted", spans: [{ text: "two" }] },
  { type: "numbered", spans: [{ text: "first" }] },
  { type: "todo", checked: true, spans: [{ text: "done" }] },
  { type: "todo", checked: false, indent: 1, spans: [{ text: "open" }] },
  { type: "quote", spans: [{ text: "said" }] },
  { type: "quote", spans: [{ text: "twice", marks: ["italic"] }] },
  { type: "code", spans: [{ text: "const a = 1;\nconst b = 2;" }] },
  { type: "paragraph", spans: [] },
];

describe("rich text and editor documents", () => {
  it("round-trips every block type, indent and mark", () => {
    expect(docToRich(richToDoc(blocks))).toEqual(blocks);
  });

  it("nests indented list items inside the item above", () => {
    const doc = richToDoc(blocks.slice(2, 6));
    expect(doc.content).toHaveLength(1);
    const list = doc.content?.[0];
    expect(list?.type).toBe("bulletList");
    expect(list?.content).toHaveLength(2);
    const nested = list?.content?.[0]?.content?.[1];
    expect(nested?.type).toBe("bulletList");
    expect(nested?.content?.[0]?.content?.[1]?.type).toBe("orderedList");
  });

  it("keeps quotes together and gives an empty document one paragraph", () => {
    const quote = richToDoc(blocks.slice(9, 11)).content?.[0];
    expect(quote?.type).toBe("blockquote");
    expect(quote?.content).toHaveLength(2);
    expect(richToDoc([])).toEqual({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
  });

  it("hangs a list that starts indented off an empty item", () => {
    const rich = docToRich(
      richToDoc([{ type: "bulleted", indent: 1, spans: [{ text: "x" }] }]),
    );
    expect(rich).toEqual([
      { type: "bulleted", spans: [] },
      { type: "bulleted", indent: 1, spans: [{ text: "x" }] },
    ]);
  });

  it("drops what boards cannot hold", () => {
    expect(
      docToRich({
        type: "doc",
        content: [
          { type: "horizontalRule" },
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "x",
                marks: [{ type: "highlight" }, { type: "italic" }],
              },
              { type: "image" },
            ],
          },
        ],
      }),
    ).toEqual([
      { type: "paragraph", spans: [{ text: "x", marks: ["italic"] }] },
    ]);
  });
});
