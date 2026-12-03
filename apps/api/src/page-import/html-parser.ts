// A small, forgiving HTML reader for imported files. It builds a plain tree
// of elements and text; nothing is ever executed, fetched or rendered. The
// converter decides which elements mean something and ignores the rest, so
// scripts, styles, frames and event handlers have nowhere to go.

export type HtmlElement = {
  type: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
};
export type HtmlText = { type: "text"; text: string };
export type HtmlNode = HtmlElement | HtmlText;

const MAX_DEPTH = 200;
const MAX_NODES = 200_000;
const MAX_ATTRIBUTES = 32;

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** Elements whose content is text up to their own end tag. */
const RAW_TEXT_TAGS = new Set([
  "script",
  "style",
  "textarea",
  "title",
  "iframe",
  "noscript",
  "noembed",
  "noframes",
  "xmp",
]);

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "details",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  bull: "•",
  middot: "·",
  deg: "°",
  times: "×",
  divide: "÷",
  plusmn: "±",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  sect: "§",
  para: "¶",
  larr: "←",
  rarr: "→",
  uarr: "↑",
  darr: "↓",
  harr: "↔",
  le: "≤",
  ge: "≥",
  ne: "≠",
  infin: "∞",
  micro: "µ",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  zwnj: "‌",
  zwj: "‍",
  shy: "­",
};

/** Named, decimal and hexadecimal character references. */
export function decodeEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(
    /&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,15});?/g,
    (match, name: string) => {
      if (name[0] === "#") {
        const code =
          name[1] === "x" || name[1] === "X"
            ? Number.parseInt(name.slice(2), 16)
            : Number.parseInt(name.slice(1), 10);
        if (
          !Number.isFinite(code) ||
          code <= 0 ||
          code > 0x10ffff ||
          (code >= 0xd800 && code <= 0xdfff)
        ) {
          return "�";
        }
        return String.fromCodePoint(code);
      }
      return ENTITIES[name] ?? match;
    },
  );
}

const TAG_NAME = /^[a-zA-Z][a-zA-Z0-9:-]*/;
const WHITESPACE = /\s/;

function readAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let index = 0;
  let count = 0;
  while (index < source.length && count < MAX_ATTRIBUTES) {
    while (
      index < source.length &&
      (WHITESPACE.test(source[index] ?? "") || source[index] === "/")
    ) {
      index += 1;
    }
    const start = index;
    while (
      index < source.length &&
      !WHITESPACE.test(source[index] ?? "") &&
      source[index] !== "=" &&
      source[index] !== "/"
    ) {
      index += 1;
    }
    const name = source.slice(start, index).toLowerCase();
    if (!name) break;
    while (index < source.length && WHITESPACE.test(source[index] ?? "")) {
      index += 1;
    }
    let value = "";
    if (source[index] === "=") {
      index += 1;
      while (index < source.length && WHITESPACE.test(source[index] ?? "")) {
        index += 1;
      }
      const quote = source[index];
      if (quote === '"' || quote === "'") {
        const end = source.indexOf(quote, index + 1);
        const stop = end < 0 ? source.length : end;
        value = source.slice(index + 1, stop);
        index = stop + 1;
      } else {
        const valueStart = index;
        while (index < source.length && !WHITESPACE.test(source[index] ?? "")) {
          index += 1;
        }
        value = source.slice(valueStart, index);
      }
    }
    if (!(name in attrs)) attrs[name] = decodeEntities(value);
    count += 1;
  }
  return attrs;
}

/** The end of a tag that starts at `from`: the first `>` outside quotes. */
function tagEnd(html: string, from: number): number {
  let quote = "";
  for (let index = from; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index;
    }
  }
  return -1;
}

/**
 * Parses HTML into a tree under a synthetic root. Never throws: broken
 * markup is read the way browsers roughly do, and past the size limits the
 * rest of the input is dropped.
 */
export function parseHtml(html: string): HtmlElement {
  const root: HtmlElement = {
    type: "element",
    tag: "#root",
    attrs: {},
    children: [],
  };
  const stack: HtmlElement[] = [root];
  let nodes = 0;
  const top = () => stack[stack.length - 1] ?? root;

  const addText = (text: string) => {
    if (!text) return;
    const parent = top();
    const last = parent.children[parent.children.length - 1];
    if (last?.type === "text") last.text += text;
    else {
      parent.children.push({ type: "text", text });
      nodes += 1;
    }
  };

  /** Closes open elements down to and including the nearest `tag`. */
  const closeTo = (tag: string, stopAt: ReadonlySet<string>) => {
    for (let index = stack.length - 1; index > 0; index -= 1) {
      const open = stack[index]?.tag ?? "";
      if (open === tag) {
        stack.length = index;
        return;
      }
      if (stopAt.has(open)) return;
    }
  };

  const LIST_SCOPE = new Set(["ul", "ol", "table"]);
  const TABLE_SCOPE = new Set(["table"]);
  const ROW_SCOPE = new Set(["tr", "table"]);
  const CELL_SCOPE = new Set(["td", "th", "table", "li", "blockquote"]);

  let index = 0;
  while (index < html.length && nodes < MAX_NODES) {
    const open = html.indexOf("<", index);
    if (open < 0) {
      addText(decodeEntities(html.slice(index)));
      break;
    }
    if (open > index) addText(decodeEntities(html.slice(index, open)));

    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      index = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[open + 1] === "!" || html[open + 1] === "?") {
      const end = html.indexOf(">", open);
      index = end < 0 ? html.length : end + 1;
      continue;
    }

    const closing = html[open + 1] === "/";
    const nameMatch = TAG_NAME.exec(
      html.slice(open + (closing ? 2 : 1), open + 66),
    );
    if (!nameMatch) {
      addText("<");
      index = open + 1;
      continue;
    }
    const tag = nameMatch[0].toLowerCase();
    const end = tagEnd(html, open);
    if (end < 0) {
      // An unfinished tag at the end of the file: drop it.
      break;
    }
    index = end + 1;

    if (closing) {
      for (let depth = stack.length - 1; depth > 0; depth -= 1) {
        if (stack[depth]?.tag === tag) {
          stack.length = depth;
          break;
        }
      }
      continue;
    }

    const inner = html.slice(open + 1 + tag.length, end);
    const element: HtmlElement = {
      type: "element",
      tag,
      attrs: readAttributes(inner),
      children: [],
    };

    // The implied end tags that matter for structure.
    if (BLOCK_TAGS.has(tag)) closeTo("p", CELL_SCOPE);
    if (tag === "li") closeTo("li", LIST_SCOPE);
    if (tag === "dt" || tag === "dd") {
      closeTo("dt", LIST_SCOPE);
      closeTo("dd", LIST_SCOPE);
    }
    if (tag === "tr") closeTo("tr", TABLE_SCOPE);
    if (tag === "td" || tag === "th") {
      closeTo("td", ROW_SCOPE);
      closeTo("th", ROW_SCOPE);
    }
    if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
      closeTo("thead", TABLE_SCOPE);
      closeTo("tbody", TABLE_SCOPE);
      closeTo("tfoot", TABLE_SCOPE);
    }

    top().children.push(element);
    nodes += 1;

    if (RAW_TEXT_TAGS.has(tag)) {
      const endTag = new RegExp(`</${tag}`, "gi");
      endTag.lastIndex = index;
      const rawEnd = endTag.exec(html)?.index ?? -1;
      // Only a title's text is ever read; the others are dropped later.
      if (tag === "title") {
        const raw = html.slice(index, rawEnd < 0 ? html.length : rawEnd);
        element.children.push({ type: "text", text: decodeEntities(raw) });
      }
      if (rawEnd < 0) break;
      const close = html.indexOf(">", rawEnd);
      index = close < 0 ? html.length : close + 1;
      continue;
    }

    const selfClosing = inner.trimEnd().endsWith("/");
    if (VOID_TAGS.has(tag) || selfClosing) continue;
    // Deeper than any real document: keep reading, but flat.
    if (stack.length < MAX_DEPTH) stack.push(element);
  }
  return root;
}

/** The text inside a node, without any markup. */
export function textOf(node: HtmlNode): string {
  if (node.type === "text") return node.text;
  return node.children.map(textOf).join("");
}

/** The first element with this tag, depth first. */
export function findElement(
  node: HtmlElement,
  tag: string,
): HtmlElement | null {
  for (const child of node.children) {
    if (child.type !== "element") continue;
    if (child.tag === tag) return child;
    const nested = findElement(child, tag);
    if (nested) return nested;
  }
  return null;
}
