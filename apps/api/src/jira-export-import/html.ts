import {
  type HtmlElement,
  type HtmlNode,
  parseHtml,
} from "../page-import/html-parser";

// The XML export writes descriptions and comments as HTML. Tasks hold
// Markdown, so the HTML is reduced to the Markdown that says the same:
// headings, lists, quotes, code, emphasis and links to web addresses.
// Everything else (scripts, styles, attributes, pictures) leaves only its
// text behind.

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;
const SKIPPED = new Set(["script", "style", "head", "iframe", "object"]);

function escapeText(value: string) {
  return value.replace(/([\\`*_[\]<>])/g, "\\$1").replace(/\s+/g, " ");
}

function inline(nodes: readonly HtmlNode[]): string {
  let out = "";
  for (const node of nodes) {
    if (node.type === "text") {
      out += escapeText(node.text);
      continue;
    }
    if (SKIPPED.has(node.tag)) continue;
    const inner = inline(node.children);
    if (node.tag === "br") out += "\n";
    else if (node.tag === "b" || node.tag === "strong") {
      out += inner.trim() ? `**${inner.trim()}**` : "";
    } else if (node.tag === "i" || node.tag === "em") {
      out += inner.trim() ? `_${inner.trim()}_` : "";
    } else if (node.tag === "code" || node.tag === "tt") {
      const text = plain(node).replace(/`/g, "'");
      out += text ? `\`${text}\`` : "";
    } else if (node.tag === "a") {
      const href = (node.attrs.href ?? "").trim();
      const label = inner.trim() || escapeText(href);
      out +=
        SAFE_LINK.test(href) && !/[\s()]/.test(href)
          ? `[${label}](${href})`
          : label;
    } else if (node.tag === "img") {
      out += escapeText(node.attrs.alt ?? "");
    } else {
      out += inner;
    }
  }
  return out;
}

function plain(node: HtmlNode): string {
  if (node.type === "text") return node.text;
  if (SKIPPED.has(node.tag)) return "";
  if (node.tag === "br") return "\n";
  return node.children.map(plain).join("");
}

const BLOCKS = new Set([
  "p",
  "div",
  "ul",
  "ol",
  "li",
  "pre",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "hr",
  "body",
  "html",
  "section",
  "article",
]);

function blocks(nodes: readonly HtmlNode[], depth: number): string[] {
  const out: string[] = [];
  let run: HtmlNode[] = [];
  const flush = () => {
    const text = inline(run).trim();
    if (text) out.push(text);
    run = [];
  };
  for (const node of nodes) {
    if (node.type === "text" || !BLOCKS.has(node.tag)) {
      if (node.type === "element" && SKIPPED.has(node.tag)) continue;
      run.push(node);
      continue;
    }
    flush();
    out.push(...block(node, depth));
  }
  flush();
  return out;
}

function list(node: HtmlElement, depth: number): string[] {
  const ordered = node.tag === "ol";
  const lines: string[] = [];
  let number = 0;
  for (const child of node.children) {
    if (child.type !== "element" || child.tag !== "li") continue;
    number += 1;
    const marker = ordered ? `${number}. ` : "- ";
    const parts = blocks(child.children, depth + 1);
    const [first = "", ...rest] = parts.join("\n").split("\n");
    // What follows the first line sits under the item's text.
    const indent = " ".repeat(marker.length);
    lines.push(`${marker}${first}`);
    for (const line of rest) lines.push(`${indent}${line}`);
  }
  return lines.length > 0 ? [lines.join("\n")] : [];
}

function block(node: HtmlElement, depth: number): string[] {
  if (depth > 40) return [escapeText(plain(node))];
  const heading = /^h([1-6])$/.exec(node.tag);
  if (heading) {
    const text = inline(node.children).trim().replace(/\n+/g, " ");
    return text ? [`${"#".repeat(Number(heading[1]))} ${text}`] : [];
  }
  if (node.tag === "ul" || node.tag === "ol") return list(node, depth);
  if (node.tag === "pre") {
    const text = plain(node).replace(/\n+$/, "");
    const fence = text.includes("```") ? "~~~" : "```";
    return text.trim() ? [`${fence}\n${text}\n${fence}`] : [];
  }
  if (node.tag === "blockquote") {
    const inner = blocks(node.children, depth + 1).join("\n\n");
    return inner
      ? [
          inner
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n"),
        ]
      : [];
  }
  if (node.tag === "hr") return ["---"];
  if (node.tag === "tr") {
    const cells = node.children
      .filter(
        (child): child is HtmlElement =>
          child.type === "element" &&
          (child.tag === "td" || child.tag === "th"),
      )
      .map((cell) => inline(cell.children).trim().replace(/\n+/g, " "));
    return cells.some(Boolean) ? [cells.join(" | ")] : [];
  }
  return blocks(node.children, depth + 1);
}

/** Markdown that says what the HTML says; plain text passes through. */
export function htmlToMarkdown(html: string): string {
  const source = html.trim();
  if (!source) return "";
  if (!/[<&]/.test(source)) return source;
  return blocks(parseHtml(source).children, 0).join("\n\n").trim();
}
