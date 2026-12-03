import { markdownToJson } from "@margaya/editor-schema";
import { decodeEntities } from "./html-parser";
import type { JSONContent } from "./node";

// Markdown files of an export: the optional front matter block, the title,
// and the editor's own Markdown reader for everything else.

const FRONT_MATTER =
  /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const MAX_FRONT_MATTER = 64 * 1024;

function withoutBom(text: string) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function unquote(value: string) {
  const trimmed = value.trim();
  const quote = trimmed[0];
  return (quote === '"' || quote === "'") && trimmed.endsWith(quote)
    ? trimmed.slice(1, -1)
    : trimmed;
}

/** Splits off a leading `---` block and reads its `title:` line. */
export function splitFrontMatter(source: string): {
  title: string;
  body: string;
} {
  const text = withoutBom(source);
  const match = FRONT_MATTER.exec(text.slice(0, MAX_FRONT_MATTER));
  if (!match) return { title: "", body: text };
  const title = /^title[ \t]*:[ \t]*(.+)$/im.exec(match[1] ?? "")?.[1] ?? "";
  return { title: unquote(title), body: text.slice(match[0].length) };
}

/** Plain text of a heading line: emphasis, code and link syntax removed. */
function plainHeading(value: string) {
  return value
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]/g, "")
    .replace(/\\(.)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** The title a Markdown file gives itself, without converting it. */
export function peekMarkdownTitle(source: string): string {
  const { title, body } = splitFrontMatter(source);
  if (title) return title;
  const first = body.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  const heading = /^ {0,3}#[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(first)?.[1];
  return heading ? plainHeading(heading) : "";
}

/** The title an HTML file gives itself: `<title>`, else its first `<h1>`. */
export function peekHtmlTitle(source: string): string {
  const head = source.slice(0, 256 * 1024);
  const raw =
    /<title[^>]*>([\s\S]*?)<\/title/i.exec(head)?.[1] ??
    /<h1[^>]*>([\s\S]*?)<\/h1/i.exec(head)?.[1] ??
    "";
  return decodeEntities(raw.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function textOfNode(node: JSONContent): string {
  if (typeof node.text === "string") return node.text;
  return (node.content ?? []).map(textOfNode).join("");
}

/**
 * Drops a first-level heading that opens the document and repeats the
 * page's title: the page shows its title above the content already.
 */
export function withoutTitleHeading(
  document: JSONContent,
  title: string,
): JSONContent {
  const [first, ...rest] = document.content ?? [];
  if (first?.type !== "heading" || first.attrs?.level !== 1) return document;
  const same =
    textOfNode(first).replace(/\s+/g, " ").trim().toLowerCase() ===
    title.replace(/\s+/g, " ").trim().toLowerCase();
  return same ? { ...document, content: rest } : document;
}

/** A Markdown file as an editor document (front matter left out). */
export function markdownToDocument(source: string): JSONContent {
  return markdownToJson(splitFrontMatter(source).body);
}
