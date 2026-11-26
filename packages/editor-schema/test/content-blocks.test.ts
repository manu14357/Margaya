import { describe, expect, it } from "vitest";
import {
  jsonToMarkdown,
  jsonToPlainText,
  markdownToJson,
  normalizeDocument,
} from "../src/index";

function expectStable(markdown: string) {
  expect(jsonToMarkdown(markdownToJson(markdown))).toBe(markdown);
}

function inline(markdown: string) {
  return markdownToJson(markdown).content?.[0]?.content ?? [];
}

describe("bookmark card", () => {
  const tag =
    '<margaya-bookmark url="https://example.com/post?a=1&amp;b=2" title="Tom &amp; &quot;Jerry&quot;" description="A &lt;story&gt;" site-name="Example" icon="https://example.com/favicon.ico" image="https://cdn.example.com/a.png" />';

  it("reads and writes every field", () => {
    const json = markdownToJson(`Intro\n\n${tag}\n\nAfter`);
    expect(json.content?.[1]).toEqual({
      type: "bookmarkCard",
      attrs: {
        url: "https://example.com/post?a=1&b=2",
        title: 'Tom & "Jerry"',
        description: "A <story>",
        siteName: "Example",
        iconUrl: "https://example.com/favicon.ico",
        imageUrl: "https://cdn.example.com/a.png",
      },
    });
    expectStable(`Intro\n\n${tag}\n\nAfter`);
  });

  it("leaves empty fields out and drops non-http URLs", () => {
    const json = markdownToJson(
      '<margaya-bookmark url="https://example.com" icon="javascript:alert(1)" image="data:image/png;base64,AA" />',
    );
    expect(json.content?.[0]?.attrs).toMatchObject({
      url: "https://example.com",
      iconUrl: "",
      imageUrl: "",
    });
    expect(jsonToMarkdown(json)).toBe(
      '<margaya-bookmark url="https://example.com" />',
    );
  });

  it("sanitizes stored attributes and counts as search text", () => {
    const doc = normalizeDocument({
      type: "doc",
      content: [
        {
          type: "bookmarkCard",
          attrs: {
            url: "https://example.com",
            title: "Launch",
            description: "Notes",
            imageUrl: "javascript:void(0)",
          },
        },
      ],
    });
    expect(doc.content?.[0]?.attrs?.imageUrl).toBe("");
    expect(jsonToPlainText(doc)).toBe("Launch Notes https://example.com");
  });
});

describe("equation block", () => {
  it("reads $$ fences and writes them back", () => {
    const markdown =
      "Before\n\n$$\n\\int_0^1 x^2 \\, dx\n= \\frac{1}{3}\n$$\n\nAfter";
    const json = markdownToJson(markdown);
    expect(json.content?.[1]).toEqual({
      type: "mathBlock",
      attrs: { latex: "\\int_0^1 x^2 \\, dx\n= \\frac{1}{3}" },
    });
    expectStable(markdown);
  });

  it("reads a one-line $$ block and an empty block", () => {
    expect(markdownToJson("$$ e^{i\\pi} + 1 = 0 $$").content?.[0]).toEqual({
      type: "mathBlock",
      attrs: { latex: "e^{i\\pi} + 1 = 0" },
    });
    expectStable("$$\n$$");
  });

  it("drops blank lines inside the source", () => {
    const json = {
      type: "doc",
      content: [{ type: "mathBlock", attrs: { latex: "a\n\n  \nb" } }],
    };
    expect(jsonToMarkdown(json)).toBe("$$\na\nb\n$$");
  });

  it("works inside lists and callouts", () => {
    const list = markdownToJson("- item\n\n  $$\n  x\n  $$");
    expect(
      list.content?.[0]?.content?.[0]?.content?.map((node) => node.type),
    ).toEqual(["paragraph", "mathBlock"]);
    expectStable(jsonToMarkdown(list));
    const callout = markdownToJson("> [!NOTE]\n> $$\n> y = mx\n> $$");
    expect(callout.content?.[0]?.content?.[0]?.type).toBe("mathBlock");
  });
});

describe("inline maths", () => {
  it("reads $…$ inside a sentence and writes it back", () => {
    expect(inline("Energy $E = mc^2$ here")).toEqual([
      { type: "text", text: "Energy " },
      { type: "mathInline", attrs: { latex: "E = mc^2" } },
      { type: "text", text: " here" },
    ]);
    expectStable("Energy $E = mc^2$ here");
    expectStable("Sum $\\sum_{i=1}^n i$.");
  });

  it("reads $$…$$ inside a sentence as inline maths", () => {
    expect(inline("so $$a+b$$ ok")[1]).toEqual({
      type: "mathInline",
      attrs: { latex: "a+b" },
    });
    expect(jsonToMarkdown(markdownToJson("so $$a+b$$ ok"))).toBe("so $a+b$ ok");
  });

  it("leaves prices, spaced dollars and escapes as text", () => {
    for (const text of [
      "It costs $5 and $10.",
      "From $20/$30 a month",
      "Pay $ 5 $ later",
      "Literal \\$x\\$ here",
    ]) {
      const nodes = inline(text);
      expect(nodes.every((node) => node.type === "text")).toBe(true);
    }
  });

  it("keeps escaped dollars and escapes bare ones on write", () => {
    expectStable("Price $\\$5 + x$ now");
    const json = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "mathInline", attrs: { latex: "a $ b\nc" } }],
        },
      ],
    };
    expect(jsonToMarkdown(json)).toBe("$a \\$ b c$");
  });

  it("is not read inside code", () => {
    expect(inline("`$x$`")[0]?.marks?.[0]?.type).toBe("code");
  });
});

describe("date chip", () => {
  it("reads and writes the day", () => {
    const markdown = 'Due <margaya-date date="2026-11-27"></margaya-date>.';
    expect(inline(markdown)[1]).toEqual({
      type: "dateChip",
      attrs: { date: "2026-11-27" },
    });
    expectStable(markdown);
    expect(jsonToPlainText(markdownToJson(markdown))).toBe("Due 2026-11-27.");
  });

  it("drops days that don't exist", () => {
    const json = markdownToJson(
      'On <margaya-date date="2026-02-30"></margaya-date> x',
    );
    expect(json.content?.[0]?.content?.[1]?.attrs?.date).toBe("");
    expect(jsonToMarkdown(json)).toBe("On  x");
  });
});
