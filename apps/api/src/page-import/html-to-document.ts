import {
  findElement,
  type HtmlElement,
  type HtmlNode,
  parseHtml,
  textOf,
} from "./html-parser";
import type { JSONContent } from "./node";

// HTML to the page editor's document. Only the elements listed here become
// anything: headings, paragraphs, lists, task lists, quotes, code blocks,
// tables, rules, images, links and inline marks. Every other element is
// either read through for its text or dropped with what it holds, and no
// attribute is copied except the few named below, so imported markup can't
// carry scripts, styles, frames or event handlers into a page.

type Mark = { type: string; attrs?: Record<string, unknown> };

/** Dropped together with everything inside them. */
const DROPPED = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "noscript",
  "template",
  "svg",
  "math",
  "canvas",
  "audio",
  "video",
  "head",
  "title",
  "link",
  "meta",
  "base",
  "select",
  "button",
  "textarea",
  "input",
  "dialog",
  "map",
  "area",
]);

const INLINE_MARKS: Record<string, string> = {
  b: "bold",
  strong: "bold",
  i: "italic",
  em: "italic",
  u: "underline",
  ins: "underline",
  s: "strike",
  strike: "strike",
  del: "strike",
  code: "code",
  kbd: "code",
  samp: "code",
  tt: "code",
};

const MAX_SPAN = 20;
const MAX_CODE_LANGUAGE = 40;

function span(value: string | undefined): number {
  const number = Number.parseInt(value ?? "", 10);
  return Number.isInteger(number) && number > 1
    ? Math.min(number, MAX_SPAN)
    : 1;
}

function hasClass(element: HtmlElement, name: string) {
  return (element.attrs.class ?? "").split(/\s+/).includes(name);
}

function sameMarks(a: Mark[] | undefined, b: Mark[] | undefined) {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

/** Collects inline content and turns runs of it into paragraphs. */
class Blocks {
  readonly blocks: JSONContent[] = [];
  private inline: JSONContent[] = [];

  text(value: string, marks: Mark[]) {
    let text = value.replace(/[\t\n\r\f ]+/g, " ");
    const last = this.inline[this.inline.length - 1];
    const afterSpace =
      !last ||
      last.type === "hardBreak" ||
      (last.type === "text" && (last.text ?? "").endsWith(" "));
    if (afterSpace && text.startsWith(" ")) text = text.slice(1);
    if (!text) return;
    if (last?.type === "text" && sameMarks(last.marks as Mark[], marks)) {
      last.text = `${last.text ?? ""}${text}`;
      return;
    }
    this.inline.push(
      marks.length > 0
        ? { type: "text", text, marks: marks.map((mark) => ({ ...mark })) }
        : { type: "text", text },
    );
  }

  hardBreak() {
    if (this.inline.length > 0) this.inline.push({ type: "hardBreak" });
  }

  /** The pending inline content, trimmed; empty when it is only space. */
  takeInline(): JSONContent[] {
    const content = this.inline;
    this.inline = [];
    while (content[content.length - 1]?.type === "hardBreak") content.pop();
    const last = content[content.length - 1];
    if (last?.type === "text") {
      last.text = (last.text ?? "").replace(/ +$/, "");
      if (!last.text) content.pop();
    }
    return content;
  }

  flush() {
    const content = this.takeInline();
    if (content.length > 0) this.blocks.push({ type: "paragraph", content });
  }

  block(node: JSONContent) {
    this.flush();
    this.blocks.push(node);
  }
}

function codeLanguage(element: HtmlElement): string | null {
  const candidates = [element, findElement(element, "code")];
  for (const candidate of candidates) {
    const match = /(?:^|\s)(?:language|lang)-([\w#+.-]+)/.exec(
      candidate?.attrs.class ?? "",
    );
    if (match?.[1]) return match[1].slice(0, MAX_CODE_LANGUAGE);
  }
  return null;
}

/** Preformatted text: line breaks kept, `<br>` read as a new line. */
function preText(node: HtmlNode): string {
  if (node.type === "text") return node.text;
  if (node.tag === "br") return "\n";
  if (DROPPED.has(node.tag)) return "";
  return node.children.map(preText).join("");
}

function checkboxOf(item: HtmlElement): boolean | null {
  if ("data-checked" in item.attrs) {
    return item.attrs["data-checked"] !== "false";
  }
  const stack: HtmlNode[] = [...item.children];
  let seen = 0;
  // A checkbox at the start of the item, before any text and any nested list.
  while (stack.length > 0 && seen < 12) {
    const node = stack.shift();
    seen += 1;
    if (!node) break;
    if (node.type === "text") {
      if (node.text.trim()) return null;
      continue;
    }
    if (node.tag === "input") {
      return (node.attrs.type ?? "").toLowerCase() === "checkbox"
        ? "checked" in node.attrs
        : null;
    }
    if (node.tag === "ul" || node.tag === "ol") return null;
    stack.unshift(...node.children);
  }
  return null;
}

function convertChildren(
  children: readonly HtmlNode[],
  out: Blocks,
  marks: Mark[],
) {
  for (const child of children) convertNode(child, out, marks);
}

/** The blocks an element holds, as the content of a container node. */
function containerBlocks(element: HtmlElement): JSONContent[] {
  const inner = new Blocks();
  convertChildren(element.children, inner, []);
  inner.flush();
  return inner.blocks;
}

/** `paragraph block*`: list and task items start with a paragraph. */
function itemContent(element: HtmlElement): JSONContent[] {
  const blocks = containerBlocks(element);
  if (blocks[0]?.type !== "paragraph") blocks.unshift({ type: "paragraph" });
  return blocks;
}

function convertList(element: HtmlElement, out: Blocks) {
  const items = element.children.filter(
    (child): child is HtmlElement =>
      child.type === "element" && child.tag === "li",
  );
  if (items.length === 0) {
    // A list without items: keep whatever text it has.
    out.flush();
    convertChildren(element.children, out, []);
    out.flush();
    return;
  }
  const checks = items.map(checkboxOf);
  const isTaskList =
    element.tag === "ul" &&
    (checks.every((check) => check !== null) ||
      hasClass(element, "contains-task-list") ||
      element.attrs["data-type"] === "taskList");
  if (isTaskList) {
    out.block({
      type: "taskList",
      content: items.map((item, index) => ({
        type: "taskItem",
        attrs: { checked: checks[index] === true },
        content: itemContent(item),
      })),
    });
    return;
  }
  const content = items.map((item) => ({
    type: "listItem",
    content: itemContent(item),
  }));
  if (element.tag === "ol") {
    const start = Number.parseInt(element.attrs.start ?? "", 10);
    out.block({
      type: "orderedList",
      attrs: { start: Number.isInteger(start) && start > 0 ? start : 1 },
      content,
    });
  } else {
    out.block({ type: "bulletList", content });
  }
}

function tableRows(table: HtmlElement) {
  const rows: Array<{ row: HtmlElement; header: boolean }> = [];
  const visit = (element: HtmlElement, header: boolean) => {
    for (const child of element.children) {
      if (child.type !== "element") continue;
      if (child.tag === "tr") rows.push({ row: child, header });
      else if (child.tag === "thead") visit(child, true);
      else if (child.tag === "tbody" || child.tag === "tfoot") {
        visit(child, false);
      }
    }
  };
  visit(table, false);
  return rows;
}

function convertTable(element: HtmlElement, out: Blocks) {
  const caption = element.children.find(
    (child): child is HtmlElement =>
      child.type === "element" && child.tag === "caption",
  );
  if (caption) {
    out.flush();
    convertChildren(caption.children, out, []);
    out.flush();
  }
  const rows = tableRows(element)
    .map(({ row, header }) => {
      const cells = row.children.filter(
        (child): child is HtmlElement =>
          child.type === "element" &&
          (child.tag === "td" || child.tag === "th"),
      );
      return {
        type: "tableRow",
        content: cells.map((cell) => {
          const blocks = containerBlocks(cell);
          return {
            type: header || cell.tag === "th" ? "tableHeader" : "tableCell",
            attrs: {
              colspan: span(cell.attrs.colspan),
              rowspan: span(cell.attrs.rowspan),
            },
            content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
          };
        }),
      };
    })
    .filter((row) => row.content.length > 0);
  if (rows.length > 0) out.block({ type: "table", content: rows });
}

function convertNode(node: HtmlNode, out: Blocks, marks: Mark[]) {
  if (node.type === "text") {
    out.text(node.text, marks);
    return;
  }
  const { tag } = node;
  if (DROPPED.has(tag)) return;

  const mark = INLINE_MARKS[tag];
  if (mark) {
    // Code takes no other formatting.
    const next =
      mark === "code"
        ? [...marks.filter((item) => item.type === "link"), { type: "code" }]
        : marks.some((item) => item.type === mark || item.type === "code")
          ? marks
          : [...marks, { type: mark }];
    convertChildren(node.children, out, next);
    return;
  }

  switch (tag) {
    case "a": {
      const href = (node.attrs.href ?? "").trim();
      const next =
        href && !marks.some((item) => item.type === "link")
          ? [...marks, { type: "link", attrs: { href } }]
          : marks;
      convertChildren(node.children, out, next);
      return;
    }
    case "br":
      out.hardBreak();
      return;
    case "img": {
      const src = (node.attrs.src ?? "").trim();
      if (!src) return;
      out.block({
        type: "image",
        attrs: {
          src,
          alt: node.attrs.alt || null,
          title: node.attrs.title || null,
        },
      });
      return;
    }
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6": {
      out.flush();
      const inner = new Blocks();
      convertChildren(node.children, inner, []);
      const content = inner.takeInline();
      if (content.length > 0) {
        out.block({
          type: "heading",
          attrs: { level: Number(tag[1]) },
          content,
        });
      }
      // Images or blocks inside a heading follow it.
      for (const block of inner.blocks) out.block(block);
      return;
    }
    case "ul":
    case "ol":
      convertList(node, out);
      return;
    case "blockquote": {
      const blocks = containerBlocks(node);
      if (blocks.length > 0) out.block({ type: "blockquote", content: blocks });
      return;
    }
    case "pre": {
      const text = preText(node).replace(/^\n/, "").replace(/\n$/, "");
      out.block({
        type: "codeBlock",
        attrs: { language: codeLanguage(node) },
        ...(text ? { content: [{ type: "text", text }] } : {}),
      });
      return;
    }
    case "hr":
      out.block({ type: "horizontalRule" });
      return;
    case "table":
      convertTable(node, out);
      return;
    case "p":
    case "div":
    case "section":
    case "article":
    case "main":
    case "header":
    case "footer":
    case "aside":
    case "nav":
    case "figure":
    case "figcaption":
    case "details":
    case "summary":
    case "address":
    case "center":
    case "form":
    case "fieldset":
    case "dl":
    case "dt":
    case "dd":
    case "li":
    case "tr":
    case "td":
    case "th":
    case "body":
    case "html":
      out.flush();
      convertChildren(node.children, out, marks);
      out.flush();
      return;
    default:
      // Unknown and purely presentational elements: their content only.
      convertChildren(node.children, out, marks);
  }
}

export type ConvertedHtml = {
  /** The `<title>`, else the first `<h1>`; empty when the file has neither. */
  title: string;
  document: JSONContent;
};

function clean(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/** Converts an HTML file (or fragment) to an editor document. */
export function htmlToDocument(html: string): ConvertedHtml {
  const root = parseHtml(html);
  const titleElement = findElement(root, "title");
  const body = findElement(root, "body") ?? root;
  const out = new Blocks();
  convertChildren(body.children, out, []);
  out.flush();

  let title = titleElement ? clean(textOf(titleElement)) : "";
  const first = out.blocks[0];
  if (first?.type === "heading" && first.attrs?.level === 1) {
    const heading = clean(
      (first.content ?? []).map((part) => part.text ?? "").join(""),
    );
    // The page title shows the heading already.
    if (!title || title === heading) {
      title = heading;
      out.blocks.shift();
    }
  }
  return { title, document: { type: "doc", content: out.blocks } };
}
