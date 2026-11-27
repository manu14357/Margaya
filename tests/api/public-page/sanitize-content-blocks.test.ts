import type { PageDocument } from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import { sanitizePublicDocument } from "../../../apps/api/src/public-page/sanitize";

const links = {
  assetUrl: () => null,
  publishedPage: () => null,
};

describe("public copy of link cards, maths and dates", () => {
  it("keeps what they stored, with web URLs only", () => {
    const doc: PageDocument = {
      type: "doc",
      content: [
        {
          type: "bookmarkCard",
          attrs: {
            url: "https://example.com/post",
            title: "Post",
            description: "About it",
            siteName: "Example",
            iconUrl: "javascript:alert(1)",
            imageUrl: "https://cdn.example.com/a.png",
            secret: "dropped",
          },
        },
        { type: "mathBlock", attrs: { latex: "\\frac{a}{b}" } },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "On " },
            { type: "dateChip", attrs: { date: "2026-11-27" } },
            { type: "mathInline", attrs: { latex: "x^2" } },
          ],
        },
      ],
    };
    expect(sanitizePublicDocument(doc, links)).toEqual({
      type: "doc",
      content: [
        {
          type: "bookmarkCard",
          attrs: {
            url: "https://example.com/post",
            title: "Post",
            description: "About it",
            siteName: "Example",
            iconUrl: "",
            imageUrl: "https://cdn.example.com/a.png",
          },
        },
        { type: "mathBlock", attrs: { latex: "\\frac{a}{b}" } },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "On " },
            { type: "dateChip", attrs: { date: "2026-11-27" } },
            { type: "mathInline", attrs: { latex: "x^2" } },
          ],
        },
      ],
    });
  });

  it("drops cards without a web URL and malformed dates", () => {
    const doc: PageDocument = {
      type: "doc",
      content: [
        { type: "bookmarkCard", attrs: { url: "file:///etc/passwd" } },
        {
          type: "paragraph",
          content: [{ type: "dateChip", attrs: { date: "<b>soon</b>" } }],
        },
      ],
    };
    expect(sanitizePublicDocument(doc, links)).toEqual({
      type: "doc",
      content: [{ type: "paragraph", content: [] }],
    });
  });
});
