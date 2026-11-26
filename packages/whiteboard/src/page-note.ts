// A page's content as the rich text a page note draws on its canvas. The
// page is a tree of editor nodes (paragraphs, lists, tables, embeds...); a
// note holds the flat block list of ./rich-text.ts, so the tree is flattened
// here: lists become indented list blocks, quotes and callouts quote blocks,
// and blocks a canvas can't draw (tables, databases, embeds, images) become
// one line of their words or a short label. Each block remembers which
// top-level block of the page it came from, so a click on the note can
// open the page at that block.
//
// The input is plain JSON (what the editor and the server both produce), so
// the web app and the API share this without the editor's schema.

import {
  LIST_BLOCK_TYPES,
  mergeSpans,
  RICH_LIMITS,
  type RichBlock,
  type RichBlockType,
  type RichMark,
  type RichSpan,
} from "./rich-text.js";

/** The node shape of a page document (ProseMirror JSON). */
export type PageNoteNode = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: PageNoteNode[];
  text?: string;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
};

/**
 * Marks for blocks a note can't draw (an image, a database...). The defaults
 * are symbols, not words, so the server and every viewer draw the same note
 * whatever their language.
 */
export type PageNoteLabels = {
  image: string;
  table: string;
  database: string;
  embed: string;
  file: string;
};

export const DEFAULT_PAGE_NOTE_LABELS: PageNoteLabels = {
  image: "🖼",
  table: "▦",
  database: "▦",
  embed: "↗",
  file: "📎",
};

export type PageNoteContent = {
  blocks: RichBlock[];
  /** For each block, the index of the page's top-level block it came from. */
  sources: number[];
  /** Blocks or words were left out to stay within the limits. */
  truncated: boolean;
};

export const PAGE_NOTE_LIMITS = {
  /** Blocks drawn; a canvas note shows the start of a long page. */
  maxBlocks: 400,
  /** Characters drawn over all blocks. */
  maxLength: 20_000,
} as const;

const MARKS: Record<string, RichMark> = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strike: "strike",
  code: "code",
};

const SAFE_LINK = /^(https?:|mailto:)/i;

type Builder = {
  blocks: RichBlock[];
  sources: number[];
  budget: number;
  truncated: boolean;
  source: number;
  labels: PageNoteLabels;
};

const str = (value: unknown) => (typeof value === "string" ? value : "");

function spanOf(node: PageNoteNode, text: string): RichSpan {
  const span: RichSpan = { text };
  const marks: RichMark[] = [];
  for (const mark of node.marks ?? []) {
    const name = mark.type ? MARKS[mark.type] : undefined;
    if (name && !marks.includes(name)) marks.push(name);
    if (mark.type === "link") {
      const href = str(mark.attrs?.href);
      if (SAFE_LINK.test(href) && href.length <= 2_048) span.link = href;
    }
  }
  if (marks.length > 0) {
    span.marks = (
      ["bold", "italic", "underline", "strike", "code"] as RichMark[]
    ).filter((mark) => marks.includes(mark));
  }
  return span;
}

/** The inline words of a text block, as styled spans. */
function inlineSpans(node: PageNoteNode, out: RichSpan[]) {
  for (const child of node.content ?? []) {
    switch (child.type) {
      case "text":
        if (child.text) out.push(spanOf(child, child.text));
        break;
      case "hardBreak":
        out.push({ text: "\n" });
        break;
      case "margayaMention":
        out.push({ text: `@${str(child.attrs?.label)}` });
        break;
      case "margayaIssueLink":
        out.push({ text: str(child.attrs?.issueKey) });
        break;
      case "margayaPageLink":
        out.push({ text: str(child.attrs?.title) });
        break;
      case "dateChip":
        out.push({ text: str(child.attrs?.date) });
        break;
      case "mathInline":
        out.push({ text: str(child.attrs?.latex), marks: ["code"] });
        break;
      case "attachmentCard":
        out.push({ text: str(child.attrs?.name) || str(child.attrs?.title) });
        break;
      default:
        inlineSpans(child, out);
    }
  }
}

function push(
  b: Builder,
  type: RichBlockType,
  spans: RichSpan[],
  extra: Partial<RichBlock> = {},
) {
  if (b.budget <= 0 || b.blocks.length >= PAGE_NOTE_LIMITS.maxBlocks) {
    b.truncated = true;
    return;
  }
  const kept: RichSpan[] = [];
  for (const span of spans.slice(0, RICH_LIMITS.maxSpans)) {
    if (b.budget <= 0) {
      b.truncated = true;
      break;
    }
    const text = span.text.slice(0, b.budget);
    b.budget -= text.length;
    if (text.length < span.text.length) b.truncated = true;
    kept.push({ ...span, text });
  }
  const block: RichBlock = { type, spans: mergeSpans(kept), ...extra };
  if (LIST_BLOCK_TYPES.has(type)) {
    const indent = Math.min(RICH_LIMITS.maxIndent, extra.indent ?? 0);
    if (indent > 0) block.indent = indent;
    else delete block.indent;
  }
  b.blocks.push(block);
  b.sources.push(b.source);
}

function textBlock(b: Builder, node: PageNoteNode, type: RichBlockType) {
  const spans: RichSpan[] = [];
  inlineSpans(node, spans);
  if (type === "heading") {
    const level = Number(node.attrs?.level);
    push(b, type, spans, {
      level: Number.isInteger(level) && level >= 1 && level <= 6 ? level : 1,
    });
  } else push(b, type, spans);
}

function listBlock(
  b: Builder,
  list: PageNoteNode,
  type: RichBlockType,
  indent: number,
) {
  for (const item of list.content ?? []) {
    let first = true;
    for (const child of item.content ?? []) {
      if (isList(child.type)) {
        listBlock(b, child, listType(child.type), indent + 1);
        continue;
      }
      if (first && (child.type === "paragraph" || child.type === "heading")) {
        const spans: RichSpan[] = [];
        inlineSpans(child, spans);
        push(b, type, spans, {
          indent,
          ...(type === "todo" ? { checked: item.attrs?.checked === true } : {}),
        });
        first = false;
        continue;
      }
      block(b, child, indent + 1);
      first = false;
    }
    // An item without words still shows its marker.
    if (first) push(b, type, [], { indent });
  }
}

const isList = (type: string | undefined) =>
  type === "bulletList" || type === "orderedList" || type === "taskList";

const listType = (type: string | undefined): RichBlockType =>
  type === "orderedList"
    ? "numbered"
    : type === "taskList"
      ? "todo"
      : "bulleted";

/** All the words under a node, one line per text block. */
function plainLines(node: PageNoteNode): string[] {
  const lines: string[] = [];
  const walk = (current: PageNoteNode) => {
    const spans: RichSpan[] = [];
    const hasInline = (current.content ?? []).some(
      (child) => child.type === "text" || child.type === "hardBreak",
    );
    if (hasInline) {
      inlineSpans(current, spans);
      const text = spans
        .map((span) => span.text)
        .join("")
        .trim();
      if (text) lines.push(text);
      return;
    }
    for (const child of current.content ?? []) walk(child);
  };
  walk(node);
  return lines;
}

function labelled(b: Builder, mark: string, detail: string) {
  const words = detail.replace(/\s+/g, " ").trim();
  push(b, "paragraph", [{ text: words ? `${mark} ${words}` : mark }]);
}

function block(b: Builder, node: PageNoteNode, indent = 0) {
  switch (node.type) {
    case "paragraph":
      textBlock(b, node, "paragraph");
      return;
    case "heading":
      textBlock(b, node, "heading");
      return;
    case "bulletList":
    case "orderedList":
    case "taskList":
      listBlock(b, node, listType(node.type), indent);
      return;
    case "blockquote":
    case "callout":
      for (const child of node.content ?? []) {
        if (child.type === "paragraph" || child.type === "heading") {
          textBlock(b, child, "quote");
        } else block(b, child, indent);
      }
      return;
    case "codeBlock": {
      const text = (node.content ?? []).map((child) => child.text ?? "");
      push(b, "code", [{ text: text.join("") }]);
      return;
    }
    case "horizontalRule":
      push(b, "paragraph", [{ text: "———" }]);
      return;
    case "table":
      for (const row of node.content ?? []) {
        const cells = (row.content ?? []).map((cell) =>
          plainLines(cell).join(" "),
        );
        push(b, "paragraph", [{ text: cells.join("  |  ") }]);
      }
      if ((node.content ?? []).length === 0) labelled(b, b.labels.table, "");
      return;
    case "pageDatabase":
      labelled(
        b,
        b.labels.database,
        str(node.attrs?.title) ||
          str((node.attrs?.data as { title?: unknown } | null)?.title),
      );
      return;
    case "image":
      labelled(b, b.labels.image, str(node.attrs?.alt));
      return;
    case "bookmarkCard":
      labelled(
        b,
        b.labels.embed,
        str(node.attrs?.title) || str(node.attrs?.url),
      );
      return;
    case "whiteboardEmbed":
    case "embedBlock":
      labelled(
        b,
        b.labels.embed,
        str(node.attrs?.title) || str(node.attrs?.url),
      );
      return;
    case "attachmentCard":
      labelled(b, b.labels.file, str(node.attrs?.name));
      return;
    case "mathBlock":
      push(b, "code", [{ text: str(node.attrs?.latex) }]);
      return;
    default: {
      // Containers (toggles, columns...) show their children; unknown
      // leaves show their words.
      const children = node.content ?? [];
      const inline = children.some(
        (child) => child.type === "text" || child.type === "hardBreak",
      );
      if (inline) textBlock(b, node, "paragraph");
      else for (const child of children) block(b, child, indent);
    }
  }
}

/**
 * The note's blocks for a page document. Empty paragraphs keep their line,
 * as in the page, but the note never starts or ends with blank ones.
 */
export function pageNoteContent(
  doc: PageNoteNode | null | undefined,
  labels: PageNoteLabels = DEFAULT_PAGE_NOTE_LABELS,
): PageNoteContent {
  const b: Builder = {
    blocks: [],
    sources: [],
    budget: PAGE_NOTE_LIMITS.maxLength,
    truncated: false,
    source: 0,
    labels,
  };
  const top = doc?.content ?? [];
  top.forEach((node, index) => {
    if (b.truncated) return;
    b.source = index;
    block(b, node);
  });
  const blank = (index: number) => {
    const entry = b.blocks[index];
    return (
      entry?.type === "paragraph" &&
      entry.spans.every((span) => !span.text.trim())
    );
  };
  let start = 0;
  let end = b.blocks.length;
  while (start < end && blank(start)) start += 1;
  while (end > start && blank(end - 1)) end -= 1;
  return {
    blocks: b.blocks.slice(start, end),
    sources: b.sources.slice(start, end),
    truncated: b.truncated,
  };
}
