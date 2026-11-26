import { describe, expect, it } from "vitest";
import {
  jsonToMarkdown,
  jsonToPlainText,
  markdownToJson,
  normalizeDocument,
  whiteboardEmbedAttributes,
} from "../src/index";

describe("whiteboard embed", () => {
  const tag =
    '<margaya-whiteboard id="wb_1" frame="fr-2" title="Q3 &amp; &quot;launch&quot; map" />';

  it("reads and writes the board, the frame and the title", () => {
    const markdown = `Intro\n\n${tag}\n\nAfter`;
    const json = markdownToJson(markdown);
    expect(json.content?.[1]).toEqual({
      type: "whiteboardEmbed",
      attrs: {
        whiteboardId: "wb_1",
        frameId: "fr-2",
        title: 'Q3 & "launch" map',
      },
    });
    expect(jsonToMarkdown(json)).toBe(markdown);
  });

  it("embeds a whole board without a frame", () => {
    const json = markdownToJson('<margaya-whiteboard id="wb_1" />');
    expect(json.content?.[0]?.attrs).toEqual({
      whiteboardId: "wb_1",
      frameId: "",
      title: "",
    });
    expect(jsonToMarkdown(json)).toBe('<margaya-whiteboard id="wb_1" />');
  });

  it("keeps only plain ids and drops a block without a board", () => {
    expect(
      whiteboardEmbedAttributes({
        whiteboardId: "a b<script>",
        frameId: "f1",
        title: "x",
      }),
    ).toEqual({ whiteboardId: "", frameId: "", title: "x" });
    const doc = normalizeDocument({
      type: "doc",
      content: [
        { type: "whiteboardEmbed", attrs: { whiteboardId: "", title: "x" } },
        { type: "paragraph", content: [{ type: "text", text: "Kept" }] },
      ],
    });
    expect(jsonToMarkdown(doc).trim()).toBe("Kept");
  });

  it("sanitizes stored attributes and counts its title as search text", () => {
    const doc = normalizeDocument({
      type: "doc",
      content: [
        {
          type: "whiteboardEmbed",
          attrs: {
            whiteboardId: "wb_1",
            frameId: "../../etc",
            title: "  Roadmap\n board  ",
          },
        },
      ],
    });
    expect(doc.content?.[0]?.attrs).toEqual({
      whiteboardId: "wb_1",
      frameId: "",
      title: "Roadmap board",
    });
    expect(jsonToPlainText(doc)).toBe("Roadmap board");
  });
});
