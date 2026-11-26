import { describe, expect, it } from "vitest";
import {
  jsonToMarkdown,
  jsonToPlainText,
  jsonToYjsState,
  markdownToJson,
  normalizeDocument,
  referencesFromJson,
  syncedPageId,
  yjsStateToJson,
} from "../src/index";

describe("synced page block", () => {
  const tag = '<margaya-synced-page id="pg_1" />';

  it("reads and writes the source page id in markdown", () => {
    const markdown = `Intro\n\n${tag}\n\nAfter`;
    const json = markdownToJson(markdown);
    expect(json.content?.[1]).toEqual({
      type: "syncedPage",
      attrs: { pageId: "pg_1" },
    });
    expect(jsonToMarkdown(json)).toBe(markdown);
  });

  it("survives the Yjs round trip", () => {
    const json = markdownToJson(tag);
    expect(yjsStateToJson(jsonToYjsState(json)).content?.[0]).toEqual({
      type: "syncedPage",
      attrs: { pageId: "pg_1" },
    });
  });

  it("keeps only a plain id and drops a block without a source", () => {
    expect(syncedPageId("a b<script>")).toBe("");
    expect(syncedPageId("x".repeat(65))).toBe("");
    const doc = normalizeDocument({
      type: "doc",
      content: [
        {
          type: "syncedPage",
          attrs: { pageId: "../x", title: "Leaked title" },
        },
        { type: "paragraph", content: [{ type: "text", text: "Kept" }] },
      ],
    });
    expect(doc.content?.[0]?.attrs).toEqual({ pageId: "" });
    expect(jsonToMarkdown(doc).trim()).toBe("Kept");
  });

  it("adds none of the source's text to this page, but links the source", () => {
    const doc = normalizeDocument({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Own text" }] },
        { type: "syncedPage", attrs: { pageId: "pg_2" } },
        { type: "syncedPage", attrs: { pageId: "self" } },
      ],
    });
    expect(jsonToPlainText(doc)).toBe("Own text");
    expect(referencesFromJson(doc, { selfPageId: "self" }).pageIds).toEqual([
      "pg_2",
    ]);
  });
});
