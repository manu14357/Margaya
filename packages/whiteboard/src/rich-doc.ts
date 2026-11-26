import {
  LIST_BLOCK_TYPES,
  mergeSpans,
  RICH_MARKS,
  type RichBlock,
  type RichBlockType,
  type RichMark,
  type RichSpan,
} from "./rich-text.js";

// Converts between the board's flat rich text (blocks with list indents) and
// the nested document the in-place editor works on: nested lists become
// indented list blocks, a quote's paragraphs become quote blocks, and back.

export type DocNode = {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
};

const LIST_NODES: Record<string, { type: RichBlockType; item: string }> = {
  bulletList: { type: "bulleted", item: "listItem" },
  orderedList: { type: "numbered", item: "listItem" },
  taskList: { type: "todo", item: "taskItem" },
};

const MARK_TYPES = new Set<string>(RICH_MARKS);

function spansOf(node: DocNode): RichSpan[] {
  const spans: RichSpan[] = [];
  for (const child of node.content ?? []) {
    if (child.type === "hardBreak") {
      spans.push({ text: "\n" });
      continue;
    }
    if (child.type !== "text" || !child.text) continue;
    const marks = (child.marks ?? [])
      .map((mark) => mark.type)
      .filter((type): type is RichMark => MARK_TYPES.has(type));
    const link = child.marks?.find((mark) => mark.type === "link")?.attrs?.href;
    const span: RichSpan = { text: child.text };
    const ordered = RICH_MARKS.filter((mark) => marks.includes(mark));
    if (ordered.length > 0) span.marks = ordered;
    if (typeof link === "string" && link) span.link = link;
    spans.push(span);
  }
  return mergeSpans(spans);
}

function textBlocks(
  node: DocNode,
  out: RichBlock[],
  as: RichBlockType | null,
  indent: number,
  checked?: boolean,
): void {
  const push = (block: RichBlock) => {
    if (as && as !== "quote") {
      block.type = as;
      if (indent > 0) block.indent = indent;
      if (as === "todo") block.checked = checked === true;
      delete block.level;
    } else if (as === "quote") {
      block.type = "quote";
      delete block.level;
    }
    out.push(block);
  };
  switch (node.type) {
    case "paragraph":
      push({ type: "paragraph", spans: spansOf(node) });
      return;
    case "heading": {
      const level = Number(node.attrs?.level ?? 1);
      push({
        type: "heading",
        level: Math.min(6, Math.max(1, Number.isFinite(level) ? level : 1)),
        spans: spansOf(node),
      });
      return;
    }
    case "codeBlock": {
      const text = (node.content ?? []).map((part) => part.text ?? "").join("");
      out.push({ type: "code", spans: text ? [{ text }] : [] });
      return;
    }
    case "blockquote":
      for (const child of node.content ?? []) {
        textBlocks(child, out, "quote", indent);
      }
      return;
    default: {
      const list = LIST_NODES[node.type];
      if (!list) return;
      const depth = as && LIST_BLOCK_TYPES.has(as) ? indent + 1 : indent;
      for (const item of node.content ?? []) {
        let first = true;
        for (const child of item.content ?? []) {
          if (LIST_NODES[child.type]) {
            textBlocks(child, out, list.type, depth);
            continue;
          }
          // A list item's later paragraphs stay in the list as items too.
          textBlocks(
            child,
            out,
            list.type,
            depth,
            first ? item.attrs?.checked === true : false,
          );
          first = false;
        }
      }
    }
  }
}

/** The editor's document as board rich text. */
export function docToRich(doc: DocNode): RichBlock[] {
  const out: RichBlock[] = [];
  for (const node of doc.content ?? []) textBlocks(node, out, null, 0);
  return out;
}

function inline(spans: readonly RichSpan[]): DocNode[] {
  const nodes: DocNode[] = [];
  for (const span of spans) {
    const marks = [
      ...(span.marks ?? []).map((type) => ({ type })),
      ...(span.link ? [{ type: "link", attrs: { href: span.link } }] : []),
    ];
    span.text.split("\n").forEach((part, index) => {
      if (index > 0) nodes.push({ type: "hardBreak" });
      if (part) {
        nodes.push({
          type: "text",
          text: part,
          ...(marks.length > 0 ? { marks } : {}),
        });
      }
    });
  }
  return nodes;
}

function paragraph(block: RichBlock): DocNode {
  const content = inline(block.spans);
  return { type: "paragraph", ...(content.length > 0 ? { content } : {}) };
}

const LIST_OF: Record<string, { list: string; item: string }> = {
  bulleted: { list: "bulletList", item: "listItem" },
  numbered: { list: "orderedList", item: "listItem" },
  todo: { list: "taskList", item: "taskItem" },
};

/** Builds nested lists from indented list blocks starting at `start`. */
function lists(
  blocks: readonly RichBlock[],
  start: number,
  depth: number,
): { nodes: DocNode[]; next: number } {
  const nodes: DocNode[] = [];
  let index = start;
  while (index < blocks.length) {
    const block = blocks[index] as RichBlock;
    if (!LIST_BLOCK_TYPES.has(block.type)) break;
    const indent = block.indent ?? 0;
    if (indent < depth) break;
    if (indent > depth) {
      const nested = lists(blocks, index, depth + 1);
      index = nested.next;
      let parent = nodes[nodes.length - 1];
      if (!parent) {
        // A deeper item with no item above it hangs off an empty one.
        const kind = LIST_OF[block.type] as { list: string; item: string };
        parent = {
          type: kind.list,
          content: [{ type: kind.item, content: [{ type: "paragraph" }] }],
        };
        nodes.push(parent);
      }
      const item = parent.content?.[parent.content.length - 1];
      item?.content?.push(...nested.nodes);
      continue;
    }
    const kind = LIST_OF[block.type] as { list: string; item: string };
    let list = nodes[nodes.length - 1];
    if (list?.type !== kind.list) {
      list = { type: kind.list, content: [] };
      nodes.push(list);
    }
    list.content?.push({
      type: kind.item,
      ...(block.type === "todo"
        ? { attrs: { checked: block.checked === true } }
        : {}),
      content: [paragraph(block)],
    });
    index++;
  }
  return { nodes, next: index };
}

/** Board rich text as a document for the editor. */
export function richToDoc(blocks: readonly RichBlock[]): DocNode {
  const content: DocNode[] = [];
  let index = 0;
  while (index < blocks.length) {
    const block = blocks[index] as RichBlock;
    if (LIST_BLOCK_TYPES.has(block.type)) {
      const built = lists(blocks, index, 0);
      content.push(...built.nodes);
      index = built.next;
      continue;
    }
    if (block.type === "quote") {
      const quote: DocNode = { type: "blockquote", content: [] };
      while (blocks[index]?.type === "quote") {
        quote.content?.push(paragraph(blocks[index] as RichBlock));
        index++;
      }
      content.push(quote);
      continue;
    }
    if (block.type === "heading") {
      const inner = inline(block.spans);
      content.push({
        type: "heading",
        attrs: { level: block.level ?? 1 },
        ...(inner.length > 0 ? { content: inner } : {}),
      });
    } else if (block.type === "code") {
      const text = block.spans.map((span) => span.text).join("");
      content.push({
        type: "codeBlock",
        ...(text ? { content: [{ type: "text", text }] } : {}),
      });
    } else content.push(paragraph(block));
    index++;
  }
  if (content.length === 0) content.push({ type: "paragraph" });
  return { type: "doc", content };
}
