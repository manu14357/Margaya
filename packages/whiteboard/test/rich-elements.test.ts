import { describe, expect, it } from "vitest";
import { createElement } from "../src/create.js";
import type { NoteElement, TextElement } from "../src/elements.js";
import { FRAME_PRESETS, framePresetOf } from "../src/frame-presets.js";
import {
  fileBadge,
  formatFileSize,
  linkHost,
  noteHeightFor,
} from "../src/render/cards.js";
import {
  layoutRichText,
  richTextSize,
  shiftItems,
} from "../src/render/rich-text.js";
import { buildElementDrawing, type TextItem } from "../src/render/shapes.js";
import { renderToSvg } from "../src/render/svg.js";
import {
  isRichTextEmpty,
  listNumbers,
  parseRichText,
  type RichBlock,
  richFromPlainText,
  richPlainText,
} from "../src/rich-text.js";
import { extractBoardText } from "../src/text.js";
import { isValidLink, parseElement } from "../src/validate.js";

// 10 units per character, so wrapping is easy to predict.
const measure = (text: string) => text.length * 10;

const layout = (
  blocks: RichBlock[],
  maxWidth = Number.POSITIVE_INFINITY,
  align: "left" | "center" | "right" = "left",
) =>
  layoutRichText(blocks, {
    maxWidth,
    fontSize: 10,
    fontFamily: "sans",
    align,
    color: "#1e1e1e",
    theme: "light",
    measure,
  });

const texts = (items: ReturnType<typeof layout>["items"]) =>
  items.filter((item): item is TextItem => item.kind === "text");

describe("parseRichText", () => {
  it("keeps known blocks, marks and safe links only", () => {
    const parsed = parseRichText(
      [
        { type: "heading", level: 9, spans: [{ text: "Title" }] },
        {
          type: "paragraph",
          spans: [
            { text: "a", marks: ["italic", "bold", "blink", "bold"] },
            { text: "b", link: "javascript:alert(1)" },
            { text: "c", link: "https://example.com" },
            { text: "" },
            { nope: true },
          ],
        },
        { type: "todo", checked: "yes", indent: 99, spans: [{ text: "t" }] },
        { type: "script", spans: [{ text: "x\u0000y" }] },
        "junk",
      ],
      1000,
      isValidLink,
    );
    expect(parsed).toEqual([
      { type: "heading", level: 6, spans: [{ text: "Title" }] },
      {
        type: "paragraph",
        spans: [
          { text: "a", marks: ["bold", "italic"] },
          { text: "b" },
          { text: "c", link: "https://example.com" },
        ],
      },
      { type: "todo", checked: false, indent: 5, spans: [{ text: "t" }] },
      { type: "paragraph", spans: [{ text: "xy" }] },
    ]);
  });

  it("merges neighbouring spans of one style and caps the words", () => {
    const parsed = parseRichText(
      [{ type: "paragraph", spans: [{ text: "ab" }, { text: "cd" }] }],
      3,
      isValidLink,
    );
    expect(parsed).toEqual([{ type: "paragraph", spans: [{ text: "abc" }] }]);
    expect(parseRichText("nope", 10, isValidLink)).toBeNull();
  });

  it("converts to and from plain text", () => {
    const blocks = richFromPlainText("one\n\ntwo");
    expect(blocks).toHaveLength(3);
    expect(richPlainText(blocks)).toBe("one\n\ntwo");
    expect(isRichTextEmpty(richFromPlainText("  \n "))).toBe(true);
  });

  it("numbers runs of numbered items per indent", () => {
    const item = (type: RichBlock["type"], indent = 0): RichBlock => ({
      type,
      indent,
      spans: [],
    });
    expect(
      listNumbers([
        item("numbered"),
        item("numbered"),
        item("numbered", 1),
        item("numbered", 1),
        item("numbered"),
        item("paragraph"),
        item("numbered"),
      ]),
    ).toEqual([1, 2, 1, 2, 3, 0, 1]);
  });
});

describe("layoutRichText", () => {
  it("wraps words to the width and aligns lines", () => {
    const blocks: RichBlock[] = [
      { type: "paragraph", spans: [{ text: "aaa bbb ccc" }] },
    ];
    const wrapped = layout(blocks, 75);
    expect(texts(wrapped.items).map((item) => item.lines[0])).toEqual([
      "aaa bbb",
      "ccc",
    ]);
    const right = texts(layout(blocks, 100, "right").items);
    expect(right[0]?.x).toBe(30);
    expect(right[1]?.x).toBe(70);
  });

  it("sizes itself to the longest line without a width", () => {
    const result = layout([
      { type: "paragraph", spans: [{ text: "short" }] },
      { type: "paragraph", spans: [{ text: "a longer one" }] },
    ]);
    expect(result.width).toBe(120);
    expect(result.height).toBeGreaterThan(2 * 10 * 1.4);
    expect(
      richTextSize([{ type: "paragraph", spans: [{ text: "abc" }] }], {
        maxWidth: 999,
        fontSize: 10,
        fontFamily: "sans",
        measure,
        autoSize: true,
      }),
    ).toEqual({ width: 30, height: 14 });
  });

  it("styles runs and draws list markers, boxes, bars and code", () => {
    const result = layout([
      { type: "heading", level: 1, spans: [{ text: "H" }] },
      {
        type: "paragraph",
        spans: [
          { text: "b", marks: ["bold", "italic"] },
          { text: "u", marks: ["underline"] },
        ],
      },
      { type: "bulleted", spans: [{ text: "x" }] },
      { type: "numbered", spans: [{ text: "y" }] },
      { type: "todo", checked: true, spans: [{ text: "z" }] },
      { type: "quote", spans: [{ text: "q" }] },
      { type: "code", spans: [{ text: "c" }] },
    ]);
    const items = texts(result.items);
    const heading = items.find((item) => item.lines[0] === "H");
    expect(heading?.fontSize).toBe(20);
    expect(heading?.fontWeight).toBe(700);
    const bold = items.find((item) => item.lines[0] === "b");
    expect(bold?.fontStyle).toBe("italic");
    expect(bold?.font).toMatch(/^italic 700 /);
    expect(items.some((item) => item.lines[0] === "1.")).toBe(true);
    const code = items.find((item) => item.lines[0] === "c");
    expect(code?.fontFamily).toMatch(/Mono/);
    // Underline, strike for the ticked to-do, bullet, box, bar, code block.
    expect(result.items.filter((item) => item.kind === "path").length).toBe(7);
  });

  it("breaks words wider than the line", () => {
    const result = layout(
      [{ type: "paragraph", spans: [{ text: "abcdefgh" }] }],
      30,
    );
    expect(texts(result.items).map((item) => item.lines[0])).toEqual([
      "abc",
      "def",
      "gh",
    ]);
  });

  it("moves items", () => {
    const [moved] = shiftItems(
      [{ kind: "path", ops: [["M", 1, 2], ["C", 1, 1, 2, 2, 3, 3], ["Z"]] }],
      10,
      20,
    );
    expect(moved?.kind === "path" && moved.ops).toEqual([
      ["M", 11, 22],
      ["C", 11, 21, 12, 22, 13, 23],
      ["Z"],
    ]);
  });
});

describe("note, link card and file card elements", () => {
  it("validates a note and rebuilds its plain copy", () => {
    const note = parseElement({
      ...createElement("note", { id: "n1" }),
      text: "stale",
      shadow: "glow",
      rich: [{ type: "heading", level: 2, spans: [{ text: "Plan" }] }],
    }) as NoteElement;
    expect(note.type).toBe("note");
    expect(note.text).toBe("Plan");
    expect(note.shadow).toBe("soft");
    expect(note.fontFamily).toBe("sans");
    expect(note.fillColor).toBe("#ffffff");
  });

  it("turns a note written as plain words into paragraphs", () => {
    const note = parseElement({
      type: "note",
      id: "n2",
      text: "one\ntwo",
    }) as NoteElement;
    expect(note.rich.map((block) => block.spans[0]?.text)).toEqual([
      "one",
      "two",
    ]);
  });

  it("loads texts saved before rich text as plain text", () => {
    const legacy = createElement("text", { id: "t1", text: "Hi" }) as Record<
      string,
      unknown
    >;
    delete legacy.rich;
    const text = parseElement(legacy) as TextElement;
    expect(text.rich).toBeNull();
    expect(text.text).toBe("Hi");
    const rich = parseElement({
      ...legacy,
      rich: [{ type: "paragraph", spans: [{ text: "New", marks: ["bold"] }] }],
    }) as TextElement;
    expect(rich.text).toBe("New");
  });

  it("refuses link cards without a safe web address", () => {
    const card = (url: unknown) =>
      parseElement({ ...createElement("bookmark", { id: "b1" }), url });
    expect(card("javascript:alert(1)")).toBeNull();
    expect(card("mailto:a@b.c")).toBeNull();
    expect(card("#element=x")).toBeNull();
    expect(card(42)).toBeNull();
    const ok = card("https://example.com/a");
    expect(ok?.type === "bookmark" && ok.url).toBe("https://example.com/a");
  });

  it("cleans file card fields", () => {
    const file = parseElement({
      ...createElement("attachment", { id: "a1" }),
      assetId: "../etc",
      name: "a\nb.pdf",
      mimeType: "text/html; evil",
      size: -5,
    });
    expect(file).toMatchObject({
      assetId: null,
      name: "a b.pdf",
      mimeType: "application/octet-stream",
      size: 0,
    });
  });

  it("puts their words in the board text", () => {
    expect(
      extractBoardText([
        createElement("note", {
          id: "n",
          text: "note words",
          order: "a1",
        }),
        createElement("attachment", { id: "a", name: "Plan.pdf", order: "a2" }),
        createElement("bookmark", {
          id: "b",
          url: "https://x.dev",
          order: "a3",
        }),
      ]),
    ).toBe("note words\nPlan.pdf\nhttps://x.dev");
  });

  it("grows a note with its words", () => {
    const note = createElement("note", {
      width: 132,
      fontSize: 10,
      rich: [{ type: "paragraph", spans: [{ text: "aaaa bbbb cccc" }] }],
    });
    // 100 units inside the padding: two lines of 14.
    expect(noteHeightFor(note, measure)).toBe(28 + 32);
  });

  it("renders notes and cards, escaping their words", () => {
    const hostile = `<script>alert("x")</script>`;
    const svg = renderToSvg(
      [
        createElement("note", {
          id: "n",
          rich: [
            {
              type: "paragraph",
              spans: [{ text: hostile, marks: ["italic"] }],
            },
          ],
        }),
        createElement("bookmark", {
          id: "b",
          x: 400,
          url: "https://www.example.com/x",
          title: hostile,
          description: hostile,
        }),
        createElement("attachment", {
          id: "a",
          y: 300,
          assetId: "asset1",
          name: `${hostile}.pdf`,
          size: 2048,
        }),
      ],
      { measureText: measure },
    );
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain('font-style="italic"');
    expect(svg).toContain("example.com");
    expect(svg).toContain("2 KB · PDF");
    expect(svg).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("draws an uploading file card without details", () => {
    const drawing = buildElementDrawing(
      createElement("attachment", { name: "a.zip" }),
      { theme: "dark", measure, background: "#000000" },
    );
    expect(drawing.items.filter((item) => item.kind === "text")).toHaveLength(
      1,
    );
  });

  it("formats file details", () => {
    expect(fileBadge("report.final.pdf", "application/pdf")).toBe("PDF");
    expect(fileBadge("README", "text/markdown")).toBe("MARK");
    expect(formatFileSize(0)).toBe("");
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(25 * 1024 * 1024)).toBe("25 MB");
    expect(linkHost("https://www.example.com/a?b")).toBe("example.com");
  });
});

describe("frame presets", () => {
  it("recognises a preset from a frame's size", () => {
    for (const preset of FRAME_PRESETS) {
      expect(framePresetOf(preset.width, preset.height)).toBe(preset.id);
    }
    expect(framePresetOf(100, 100)).toBe("custom");
  });
});
