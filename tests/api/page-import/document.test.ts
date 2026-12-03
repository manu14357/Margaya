import { describe, expect, it } from "vitest";
import {
  type LinkTarget,
  type RewriteContext,
  referencedFiles,
  rewriteDocument,
} from "../../../apps/api/src/page-import/document";
import { htmlToDocument } from "../../../apps/api/src/page-import/html-to-document";
import {
  markdownToDocument,
  peekHtmlTitle,
  peekMarkdownTitle,
  splitFrontMatter,
  withoutTitleHeading,
} from "../../../apps/api/src/page-import/markdown";
import { hrefsOf, nodesOf, textOf, typesOf } from "./doc-helpers";

const TARGETS: Record<string, LinkTarget> = {
  "other.md": { kind: "page", pageId: "page-2", title: "Other page" },
  "pics/a.png": { kind: "file", path: "pics/a.png" },
  "pics/gone.png": { kind: "file", path: "pics/gone.png" },
  "files/report.pdf": { kind: "file", path: "files/report.pdf" },
  "#top": { kind: "anchor" },
};

const context: RewriteContext = {
  resolve(href) {
    if (TARGETS[href]) return TARGETS[href];
    if (/^(https?|mailto):/.test(href)) return { kind: "external", href };
    if (/^[a-z]+:/i.test(href.trim())) return { kind: "unsafe" };
    return { kind: "missing" };
  },
  file(path) {
    if (path === "pics/gone.png") return null;
    const image = path.endsWith(".png");
    return {
      url: `https://app.example/api/asset/${image ? "img1" : "file1"}`,
      filename: path.split("/").pop() ?? path,
      mimeType: image ? "image/png" : "application/pdf",
      size: 1234,
      image,
    };
  },
};

const markdown = (source: string) =>
  rewriteDocument(markdownToDocument(source), context);
const html = (source: string) =>
  rewriteDocument(htmlToDocument(source).document, context);

// rewriteDocument checks its result against the editor's schema and falls
// back to plain paragraphs (`simplified`) when the check fails.
function expectValid(stats: { simplified: boolean }) {
  expect(stats.simplified).toBe(false);
}

describe("Markdown pages", () => {
  it("converts the usual blocks into a valid document", () => {
    const { document, stats } = markdown(
      [
        "## Heading",
        "",
        "Text with **bold**, *italic*, ~~strike~~ and `code`.",
        "",
        "- one",
        "- two",
        "  - nested",
        "",
        "1. first",
        "2. second",
        "",
        "- [x] done",
        "- [ ] open",
        "",
        "| A | B |",
        "| --- | --- |",
        "| 1 | 2 |",
        "",
        "> quoted",
        "",
        "```ts",
        "const a = 1;",
        "```",
        "",
        "---",
      ].join("\n"),
    );
    expect(document.content?.map((node) => node.type)).toEqual([
      "heading",
      "paragraph",
      "bulletList",
      "orderedList",
      "taskList",
      "table",
      "blockquote",
      "codeBlock",
      "horizontalRule",
    ]);
    expect(stats.simplified).toBe(false);
    expectValid(stats);
  });

  it("turns links between imported pages into page links", () => {
    const { document, stats } = markdown("See [the other one](other.md).");
    const link = nodesOf(document).find(
      (node) => node.type === "margayaPageLink",
    );
    expect(link?.attrs).toEqual({ pageId: "page-2", title: "Other page" });
    expect(hrefsOf(document)).toEqual([]);
    expect(stats.pageLinks).toBe(1);
    expectValid(stats);
  });

  it("stores pictures of the archive and lifts them out of the text", () => {
    const { document, stats } = markdown("Before ![A](pics/a.png) after");
    expect(document.content?.map((node) => node.type)).toEqual([
      "paragraph",
      "image",
      "paragraph",
    ]);
    expect(document.content?.[1]?.attrs).toMatchObject({
      src: "https://app.example/api/asset/img1",
      alt: "A",
    });
    expect(stats.images).toBe(1);
    expectValid(stats);
  });

  it("turns other files of the archive into attachments", () => {
    const { document, stats } = markdown("[The report](files/report.pdf)");
    const card = nodesOf(document).find(
      (node) => node.type === "attachmentCard",
    );
    expect(card?.attrs).toMatchObject({
      url: "https://app.example/api/asset/file1",
      filename: "report.pdf",
      mimeType: "application/pdf",
      size: 1234,
    });
    expect(stats.attachments).toBe(1);
    expectValid(stats);
  });

  it("leaves pictures on other sites as links and never as pictures", () => {
    const { document, stats } = markdown(
      "![Chart](https://cdn.example/chart.png)",
    );
    expect(typesOf(document)).not.toContain("image");
    expect(hrefsOf(document)).toEqual(["https://cdn.example/chart.png"]);
    expect(textOf(document)).toBe("Chart");
    expect(stats.remoteImages).toBe(1);
  });

  it("keeps the words of unsafe and missing links, without the address", () => {
    const { document, stats } = markdown(
      "[run](javascript:alert(1)) [data](data:text/html,x) [gone](nowhere.md) ![lost](pics/gone.png) ![none](pics/none.png)",
    );
    expect(hrefsOf(document)).toEqual([]);
    expect(typesOf(document)).not.toContain("image");
    expect(JSON.stringify(document)).not.toMatch(/javascript:|data:text/);
    expect(textOf(document)).toContain("run");
    expect(textOf(document)).toContain("gone");
    expect(stats.unsafeLinks).toBe(2);
    expect(stats.missingLinks).toBe(1);
    expect(stats.missingImages).toBe(2);
  });

  it("keeps web links and links inside the page", () => {
    const { document } = markdown(
      "[site](https://example.com/a) [mail](mailto:a@example.com) [up](#top)",
    );
    expect(hrefsOf(document)).toEqual([
      "https://example.com/a",
      "mailto:a@example.com",
    ]);
    expect(textOf(document)).toContain("up");
  });

  it("keeps raw HTML in Markdown as text", () => {
    const { document } = markdown(
      '<script>steal()</script>\n\n<img src=x onerror="steal()">',
    );
    for (const type of typesOf(document)) {
      expect(["doc", "paragraph", "text"]).toContain(type);
    }
  });
});

describe("HTML pages", () => {
  it("produces a valid document from a full page", () => {
    const { document, stats } = html(`
      <h2>Plan</h2>
      <p>See <a href="other.md">other</a>, <a href="javascript:steal()">bad</a>
         and <a href="files/report.pdf">the report</a>.</p>
      <ul><li>a<ul><li>b</li></ul></li></ul>
      <table><tr><th>K</th><td>V</td></tr></table>
      <img src="pics/a.png" alt="A"><img src="https://cdn.example/b.png" alt="B">
      <li>stray item</li><td>stray cell</td>`);
    expectValid(stats);
    expect(stats).toMatchObject({
      pageLinks: 1,
      unsafeLinks: 1,
      attachments: 1,
      images: 1,
      remoteImages: 1,
      simplified: false,
    });
    expect(JSON.stringify(document)).not.toContain("javascript:");
  });

  it("never keeps blocks that point at other content of a workspace", () => {
    const document = {
      type: "doc",
      content: [
        { type: "margayaMention", attrs: { id: "user-1", label: "Someone" } },
        {
          type: "paragraph",
          content: [
            { type: "margayaPageLink", attrs: { pageId: "x", title: "T" } },
            { type: "margayaIssueLink", attrs: { taskId: "t1", label: "A-1" } },
          ],
        },
        { type: "pageDatabase", attrs: { collectionId: "c1" } },
        { type: "whiteboardEmbed", attrs: { whiteboardId: "w1" } },
        { type: "syncedPage", attrs: { pageId: "p9" } },
        { type: "embedBlock", attrs: { src: "https://example.com/e" } },
        { type: "madeUpNode", content: [{ type: "text", text: "kept words" }] },
      ],
    };
    const out = rewriteDocument(document, context);
    expectValid(out.stats);
    for (const type of typesOf(out.document)) {
      expect(["doc", "paragraph", "text"]).toContain(type);
    }
    const serialized = JSON.stringify(out.document);
    expect(serialized).not.toMatch(/user-1|"c1"|"w1"|"p9"|"t1"/);
    expect(out.stats.unsupported).toBeGreaterThan(0);
  });
});

describe("referencedFiles", () => {
  it("lists each archive file a document uses once", () => {
    const document = markdownToDocument(
      "![a](pics/a.png) ![again](pics/a.png) [r](files/report.pdf) [o](other.md) ![x](https://cdn.example/x.png)",
    );
    expect(referencedFiles(document, context.resolve).sort()).toEqual([
      "files/report.pdf",
      "pics/a.png",
    ]);
  });
});

describe("titles", () => {
  it("reads front matter", () => {
    expect(
      splitFrontMatter('---\ntitle: "Launch plan"\ntags: [a]\n---\nBody'),
    ).toEqual({ title: "Launch plan", body: "Body" });
    expect(splitFrontMatter("No front matter")).toEqual({
      title: "",
      body: "No front matter",
    });
  });

  it("peeks a Markdown title", () => {
    expect(peekMarkdownTitle("---\ntitle: From front\n---\n# Heading")).toBe(
      "From front",
    );
    expect(peekMarkdownTitle("\n\n# The **big** [plan](x.md)\n\ntext")).toBe(
      "The big plan",
    );
    expect(peekMarkdownTitle("Just text\n# Later heading")).toBe("");
  });

  it("peeks an HTML title", () => {
    expect(peekHtmlTitle("<title>Tom &amp; Co</title><h1>Other</h1>")).toBe(
      "Tom & Co",
    );
    expect(peekHtmlTitle("<body><h1 class='x'>Big <em>plan</em></h1>")).toBe(
      "Big plan",
    );
    expect(peekHtmlTitle("<p>nothing</p>")).toBe("");
  });

  it("drops a first heading that repeats the title", () => {
    const document = markdownToDocument("# Launch  Plan\n\nBody");
    expect(withoutTitleHeading(document, "launch plan").content).toHaveLength(
      1,
    );
    expect(withoutTitleHeading(document, "Other").content).toHaveLength(2);
  });
});
