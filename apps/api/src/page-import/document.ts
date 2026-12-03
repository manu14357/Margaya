import {
  normalizeDocument,
  type PageDocument,
  pageSchema,
} from "@margaya/editor-schema";
import type { JSONContent } from "./node";

// The last step for every imported document, whichever format it came
// from. Only plain content survives: links and pictures are pointed at what
// the import created (pages, stored files), remote pictures become links,
// unsafe addresses lose their link, and nodes that name things inside
// Margaya (mentions, synced pages, embeds, databases) are reduced to text,
// because an imported file must not be able to reference what its author
// may not see.

export type LinkTarget =
  | { kind: "page"; pageId: string; title: string }
  | { kind: "file"; path: string }
  /** http, https, mailto or tel. */
  | { kind: "external"; href: string }
  /** A position inside the same page. */
  | { kind: "anchor" }
  /** javascript:, data:, file: and anything else that isn't a web address. */
  | { kind: "unsafe" }
  /** A relative address with nothing behind it in the archive. */
  | { kind: "missing" };

export type StoredFile = {
  url: string;
  filename: string;
  mimeType: string;
  size: number;
  /** Shown inline as a picture; other files become attachment cards. */
  image: boolean;
};

export type RewriteContext = {
  resolve(href: string): LinkTarget;
  /** The stored copy of an archive file; null when it wasn't imported. */
  file(path: string): StoredFile | null;
};

export type RewriteStats = {
  pageLinks: number;
  images: number;
  attachments: number;
  remoteImages: number;
  missingLinks: number;
  missingImages: number;
  unsafeLinks: number;
  unsupported: number;
  simplified: boolean;
};

const CONTAINERS = new Set(["blockquote", "callout"]);
const ITEM_CONTAINERS = new Set(["listItem", "taskItem", "toggleBlock"]);
const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const KEPT_BLOCKS = new Set(["codeBlock", "horizontalRule", "mathBlock"]);
const KEPT_INLINE = new Set(["hardBreak", "mathInline"]);
const KEPT_MARKS = new Set([
  "bold",
  "italic",
  "strike",
  "underline",
  "code",
  "textColor",
  "highlight",
]);

type Mark = NonNullable<JSONContent["marks"]>[number];

function linkOf(node: JSONContent): string | null {
  const mark = node.marks?.find((item) => item.type === "link");
  const href = mark?.attrs?.href;
  return typeof href === "string" ? href : mark ? "" : null;
}

function plainMarks(node: JSONContent): Mark[] {
  return (node.marks ?? []).filter((mark) => KEPT_MARKS.has(mark.type));
}

function textNode(text: string, marks: Mark[] = []): JSONContent | null {
  if (!text) return null;
  return marks.length > 0
    ? { type: "text", text, marks }
    : { type: "text", text };
}

function linkedText(text: string, href: string, marks: Mark[] = []) {
  return {
    type: "text",
    text,
    marks: [...marks, { type: "link", attrs: { href } }],
  };
}

function stringAttr(node: JSONContent, key: string): string {
  const value = node.attrs?.[key];
  return typeof value === "string" ? value : "";
}

/** What a node that names something inside Margaya reads as. */
function referenceText(node: JSONContent): string {
  switch (node.type) {
    case "margayaMention":
      return `@${stringAttr(node, "label")}`;
    case "margayaPageLink":
      return stringAttr(node, "title");
    case "margayaIssueLink":
      return stringAttr(node, "issueKey") || stringAttr(node, "url");
    case "attachmentCard":
      return stringAttr(node, "filename");
    case "dateChip":
      return stringAttr(node, "date");
    default:
      return "";
  }
}

/** Every archive file the document links to or shows. */
export function referencedFiles(
  document: JSONContent,
  resolve: RewriteContext["resolve"],
): string[] {
  const paths = new Set<string>();
  const visit = (node: JSONContent) => {
    const href = node.type === "image" ? stringAttr(node, "src") : linkOf(node);
    if (href) {
      const target = resolve(href);
      if (target.kind === "file") paths.add(target.path);
    }
    for (const child of node.content ?? []) visit(child);
  };
  visit(document);
  return [...paths];
}

class Rewriter {
  readonly stats: RewriteStats = {
    pageLinks: 0,
    images: 0,
    attachments: 0,
    remoteImages: 0,
    missingLinks: 0,
    missingImages: 0,
    unsafeLinks: 0,
    unsupported: 0,
    simplified: false,
  };

  constructor(private readonly context: RewriteContext) {}

  /** A picture: stored, turned into a link (remote), or dropped. */
  private image(node: JSONContent): JSONContent | null {
    const src = stringAttr(node, "src").trim();
    const alt = stringAttr(node, "alt");
    const target = this.context.resolve(src);
    if (target.kind === "external") {
      // Never fetched and never shown from its own server: a link instead.
      this.stats.remoteImages += 1;
      return {
        type: "paragraph",
        content: [linkedText(alt || target.href, target.href)],
      };
    }
    if (target.kind === "file") {
      const stored = this.context.file(target.path);
      if (stored?.image) {
        this.stats.images += 1;
        return {
          type: "image",
          attrs: {
            src: stored.url,
            alt: alt || null,
            title: stringAttr(node, "title") || null,
          },
        };
      }
      if (stored) {
        this.stats.attachments += 1;
        return { type: "paragraph", content: [this.attachment(stored)] };
      }
    }
    this.stats.missingImages += 1;
    return alt
      ? { type: "paragraph", content: [{ type: "text", text: alt }] }
      : null;
  }

  private attachment(stored: StoredFile): JSONContent {
    return {
      type: "attachmentCard",
      attrs: {
        url: stored.url,
        filename: stored.filename,
        mimeType: stored.mimeType,
        size: stored.size,
      },
    };
  }

  /**
   * Inline content with links resolved. Pictures written inside a line are
   * returned as blocks in between, since the editor shows them on their own.
   */
  private inline(
    nodes: readonly JSONContent[],
  ): Array<JSONContent[] | JSONContent> {
    const parts: Array<JSONContent[] | JSONContent> = [];
    let run: JSONContent[] = [];
    const push = (node: JSONContent | null) => {
      if (node) run.push(node);
    };
    const endRun = () => {
      if (run.length > 0) parts.push(run);
      run = [];
    };

    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (!node) continue;
      if (node.type === "image") {
        const image = this.image(node);
        if (image?.type === "paragraph") {
          for (const child of image.content ?? []) push(child);
        } else if (image) {
          endRun();
          parts.push(image);
        }
        continue;
      }
      if (node.type !== "text") {
        if (KEPT_INLINE.has(node.type ?? ""))
          push({ ...node, marks: undefined });
        else {
          this.stats.unsupported += 1;
          push(textNode(referenceText(node)));
        }
        continue;
      }
      const href = linkOf(node);
      if (href === null) {
        push(textNode(node.text ?? "", plainMarks(node)));
        continue;
      }
      // The whole linked run: adjacent text with the same address.
      const linked = [node];
      while (
        linkOf(nodes[index + 1] ?? {}) === href &&
        nodes[index + 1]?.type === "text"
      ) {
        index += 1;
        const next = nodes[index];
        if (next) linked.push(next);
      }
      const target = this.context.resolve(href.trim());
      if (target.kind === "page") {
        this.stats.pageLinks += 1;
        push({
          type: "margayaPageLink",
          attrs: { pageId: target.pageId, title: target.title },
        });
        continue;
      }
      if (target.kind === "file") {
        const stored = this.context.file(target.path);
        if (stored) {
          this.stats.attachments += 1;
          push(this.attachment(stored));
          continue;
        }
      }
      if (target.kind === "external") {
        for (const part of linked) {
          push(linkedText(part.text ?? "", target.href, plainMarks(part)));
        }
        continue;
      }
      if (target.kind === "unsafe") this.stats.unsafeLinks += 1;
      else if (target.kind !== "anchor") this.stats.missingLinks += 1;
      for (const part of linked)
        push(textNode(part.text ?? "", plainMarks(part)));
    }
    endRun();
    return parts;
  }

  private textBlock(node: JSONContent): JSONContent[] {
    const blocks: JSONContent[] = [];
    const parts = this.inline(node.content ?? []);
    let first = true;
    for (const part of parts) {
      if (!Array.isArray(part)) {
        blocks.push(part);
        continue;
      }
      // Text after a lifted picture continues as a paragraph.
      blocks.push(
        first && node.type === "heading"
          ? {
              type: "heading",
              attrs: { level: node.attrs?.level },
              content: part,
            }
          : { type: "paragraph", content: part },
      );
      first = false;
    }
    // A line that was empty to begin with stays, as spacing.
    if (parts.length === 0 && (node.content ?? []).length === 0) {
      blocks.push({ type: "paragraph" });
    }
    return blocks;
  }

  private withLeadingParagraph(blocks: JSONContent[]) {
    return blocks[0]?.type === "paragraph"
      ? blocks
      : [{ type: "paragraph" }, ...blocks];
  }

  blocks(nodes: readonly JSONContent[]): JSONContent[] {
    const out: JSONContent[] = [];
    for (const node of nodes) {
      const type = node.type ?? "";
      if (type === "paragraph" || type === "heading") {
        out.push(...this.textBlock(node));
      } else if (type === "image") {
        const image = this.image(node);
        if (image) out.push(image);
      } else if (KEPT_BLOCKS.has(type)) {
        out.push(node);
      } else if (LISTS.has(type)) {
        const items = (node.content ?? []).map((item) => ({
          type: item.type,
          ...(item.attrs ? { attrs: item.attrs } : {}),
          content: this.withLeadingParagraph(this.blocks(item.content ?? [])),
        }));
        if (items.length > 0) {
          out.push({
            type,
            ...(node.attrs ? { attrs: node.attrs } : {}),
            content: items,
          });
        }
      } else if (CONTAINERS.has(type) || ITEM_CONTAINERS.has(type)) {
        const inner = this.blocks(node.content ?? []);
        if (inner.length === 0) continue;
        out.push({
          type,
          ...(node.attrs ? { attrs: node.attrs } : {}),
          content: ITEM_CONTAINERS.has(type)
            ? this.withLeadingParagraph(inner)
            : inner,
        });
      } else if (type === "table") {
        const rows = (node.content ?? [])
          .map((row) => ({
            type: "tableRow",
            content: (row.content ?? []).map((cell) => {
              const inner = this.blocks(cell.content ?? []);
              return {
                type: cell.type === "tableHeader" ? "tableHeader" : "tableCell",
                ...(cell.attrs ? { attrs: cell.attrs } : {}),
                content: inner.length > 0 ? inner : [{ type: "paragraph" }],
              };
            }),
          }))
          .filter((row) => row.content.length > 0);
        if (rows.length > 0) out.push({ type: "table", content: rows });
      } else if (type === "embedBlock" || type === "bookmarkCard") {
        // An embed would load a frame from its address: keep the link only.
        this.stats.unsupported += 1;
        const target = this.context.resolve(stringAttr(node, "url"));
        if (target.kind === "external") {
          out.push({
            type: "paragraph",
            content: [linkedText(target.href, target.href)],
          });
        }
      } else {
        this.stats.unsupported += 1;
      }
    }
    return out;
  }
}

function plainText(node: JSONContent): string {
  if (typeof node.text === "string") return node.text;
  const inner = (node.content ?? []).map(plainText).join("");
  return node.type === "paragraph" || node.type === "heading"
    ? `${inner}\n`
    : inner;
}

/**
 * The document as it is stored: rewritten, normalized and checked against
 * the editor's schema. Content the schema refuses is kept as plain
 * paragraphs rather than lost.
 */
export function rewriteDocument(
  document: JSONContent,
  context: RewriteContext,
): { document: PageDocument; stats: RewriteStats } {
  const rewriter = new Rewriter(context);
  const content = rewriter.blocks(document.content ?? []);
  const normalized = normalizeDocument({ type: "doc", content });
  try {
    pageSchema().nodeFromJSON(normalized).check();
    return { document: normalized, stats: rewriter.stats };
  } catch {
    rewriter.stats.simplified = true;
    const paragraphs = plainText({ type: "doc", content })
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => ({
        type: "paragraph",
        content: [{ type: "text", text: line }],
      }));
    return {
      document: normalizeDocument({ type: "doc", content: paragraphs }),
      stats: rewriter.stats,
    };
  }
}
