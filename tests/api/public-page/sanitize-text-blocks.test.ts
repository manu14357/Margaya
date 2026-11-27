import type { PageDocument } from "@margaya/editor-schema";
import { describe, expect, it } from "vitest";
import { sanitizePublicDocument } from "../../../apps/api/src/public-page/sanitize";

const links = {
  assetUrl: () => null,
  publishedPage: () => null,
};

describe("public copy of text blocks", () => {
  it("keeps H4-H6, alignment, toggles and palette colours", () => {
    const doc: PageDocument = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 5, textAlign: "center" },
          content: [{ type: "text", text: "H5" }],
        },
        {
          type: "paragraph",
          attrs: { textAlign: "right" },
          content: [
            {
              type: "text",
              text: "red",
              marks: [
                { type: "textColor", attrs: { color: "red" } },
                { type: "highlight", attrs: { color: "yellow" } },
              ],
            },
          ],
        },
        {
          type: "toggleBlock",
          attrs: { open: false },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "S" }] },
          ],
        },
      ],
    };
    expect(sanitizePublicDocument(doc, links)).toEqual(doc);
  });

  it("drops unknown colours, alignments and levels", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 9, textAlign: "justify" },
          content: [{ type: "text", text: "H" }],
        },
        {
          type: "paragraph",
          attrs: { textAlign: "javascript:alert(1)", extra: "x" },
          content: [
            {
              type: "text",
              text: "x",
              marks: [{ type: "textColor", attrs: { color: "url(evil)" } }],
            },
          ],
        },
      ],
    } as PageDocument;
    expect(sanitizePublicDocument(doc, links)).toEqual({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "H" }],
        },
        { type: "paragraph", content: [{ type: "text", text: "x" }] },
      ],
    });
  });
});
