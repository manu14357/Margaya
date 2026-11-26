import { describe, expect, it } from "vitest";
import { createElement } from "../src/create.js";
import type { PageElement } from "../src/elements.js";
import { type PageNoteNode, pageNoteContent } from "../src/page-note.js";
import { pageCardItems, pageCardSignature } from "../src/render/page-card.js";
import { pageNoteBlockAt } from "../src/render/page-note.js";
import type { TextItem } from "../src/render/shapes.js";
import type { PageCardData } from "../src/render/types.js";
import { parseElement } from "../src/validate.js";

const measure = (text: string) => text.length * 7;

function note(props: Partial<PageElement> = {}): PageElement {
  return createElement("page", {
    id: "note",
    pageId: "page_1",
    display: "note",
    width: 600,
    height: 800,
    ...props,
  });
}

const paragraph = (text: string): PageNoteNode => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const doc: PageNoteNode = {
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: "Plan" }],
    },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Ship ", marks: [{ type: "bold" }] },
        {
          type: "text",
          text: "docs",
          marks: [{ type: "link", attrs: { href: "https://example.com" } }],
        },
        {
          type: "text",
          text: " bad",
          marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
        },
      ],
    },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [
            paragraph("one"),
            {
              type: "orderedList",
              content: [{ type: "listItem", content: [paragraph("nested")] }],
            },
          ],
        },
      ],
    },
    {
      type: "taskList",
      content: [
        {
          type: "taskItem",
          attrs: { checked: true },
          content: [paragraph("done")],
        },
      ],
    },
    { type: "blockquote", content: [paragraph("quoted")] },
    { type: "codeBlock", content: [{ type: "text", text: "let a = 1;" }] },
    {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            { type: "tableCell", content: [paragraph("A")] },
            { type: "tableCell", content: [paragraph("B")] },
          ],
        },
      ],
    },
    { type: "pageDatabase", attrs: { title: "Roadmap" } },
  ],
};

describe("page note content", () => {
  it("flattens a page into note blocks that remember their source", () => {
    const content = pageNoteContent(doc);
    expect(content.blocks.map((block) => block.type)).toEqual([
      "heading",
      "paragraph",
      "bulleted",
      "numbered",
      "todo",
      "quote",
      "code",
      "paragraph",
      "paragraph",
    ]);
    expect(content.sources).toEqual([0, 1, 2, 2, 3, 4, 5, 6, 7]);
    expect(content.blocks[0]?.level).toBe(2);
    expect(content.blocks[3]?.indent).toBe(1);
    expect(content.blocks[4]?.checked).toBe(true);
    expect(content.blocks[6]?.spans[0]?.text).toBe("let a = 1;");
    expect(content.blocks[7]?.spans[0]?.text).toBe("A  |  B");
    expect(content.blocks[8]?.spans[0]?.text).toBe("▦ Roadmap");
    expect(content.truncated).toBe(false);
  });

  it("keeps marks and safe links only", () => {
    const spans = pageNoteContent(doc).blocks[1]?.spans ?? [];
    expect(spans[0]).toEqual({ text: "Ship ", marks: ["bold"] });
    expect(spans[1]).toEqual({ text: "docs", link: "https://example.com" });
    expect(spans[2]).toEqual({ text: " bad" });
  });

  it("drops blank lines at the ends and stops at the limits", () => {
    const blank = { type: "paragraph" };
    const trimmed = pageNoteContent({
      type: "doc",
      content: [blank, paragraph("x"), blank, paragraph("y"), blank],
    });
    expect(trimmed.blocks).toHaveLength(3);
    expect(trimmed.sources).toEqual([1, 2, 3]);

    const long = pageNoteContent({
      type: "doc",
      content: Array.from({ length: 500 }, (_, i) => paragraph(`line ${i}`)),
    });
    expect(long.blocks.length).toBeLessThanOrEqual(400);
    expect(long.truncated).toBe(true);
  });

  it("reads an empty or missing document as no blocks", () => {
    expect(pageNoteContent(null).blocks).toEqual([]);
    expect(pageNoteContent({ type: "doc" }).blocks).toEqual([]);
  });
});

describe("page note element", () => {
  it("keeps the note display through validation and cards stay cards", () => {
    expect(parseElement(note())).toMatchObject({ display: "note" });
    const card = parseElement({ ...note(), display: "nonsense" });
    expect(card).not.toHaveProperty("display");
  });

  const page = (blocks = pageNoteContent(doc)): PageCardData => ({
    title: "Launch",
    icon: null,
    excerpt: "",
    blocks: blocks.blocks,
    blockSources: blocks.sources,
  });

  const texts = (items: ReturnType<typeof pageCardItems>) =>
    items
      .filter((item): item is TextItem => item.kind === "text")
      .flatMap((item) => item.lines);

  it("draws the title and the page's content", () => {
    const words = texts(
      pageCardItems(note(), { theme: "light", measure, page: page() }),
    ).join(" ");
    expect(words).toContain("Launch");
    expect(words).toContain("Plan");
    expect(words).toContain("nested");
  });

  it("cuts what does not fit and marks it", () => {
    const items = pageCardItems(note({ height: 140 }), {
      theme: "light",
      measure,
      page: page(),
    });
    const words = texts(items);
    expect(words.join(" ")).not.toContain("Roadmap");
    expect(words).toContain("…");
  });

  it("finds the page block under a point", () => {
    const element = note();
    const data = page();
    expect(pageNoteBlockAt(element, data, measure, 5)).toBeNull();
    const first = pageNoteBlockAt(element, data, measure, 100);
    expect(first).toBe(0);
    const later = pageNoteBlockAt(element, data, measure, 300);
    expect(later).toBeGreaterThan(0);
    expect(pageNoteBlockAt(element, data, measure, 790)).toBeNull();
  });

  it("changes its drawing signature when the content changes", () => {
    const before = pageCardSignature(page());
    const after = pageCardSignature(
      page(pageNoteContent({ type: "doc", content: [paragraph("other")] })),
    );
    expect(before).not.toBe(after);
  });
});
