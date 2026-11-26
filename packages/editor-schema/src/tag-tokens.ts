import type { MarkdownToken, MarkdownTokenizer } from "@tiptap/core";
import { escapeHtml, readTagAttributes } from "./escape.js";

// Tokenizers for custom tags that carry their own token data, for nodes
// defined outside nodes.ts. Same tag grammar as markdown-tokens.ts:
// `<tag a="b" />` or `<tag a="b"></tag>`.

const ATTRIBUTES = String.raw`((?:\s+[a-zA-Z][\w-]*="[^"]*")*)`;

export type TagToken = MarkdownToken & {
  type: string;
  raw: string;
  attributes: Record<string, string>;
};

function tagTokenizer(
  name: string,
  tag: string,
  level: "inline" | "block",
): MarkdownTokenizer {
  const body = `<${tag}${ATTRIBUTES}\\s*(?:\\/>|>\\s*<\\/${tag}>)`;
  // A block tag sits alone on its line; only that line's newline is taken,
  // so surrounding blank lines don't read back as empty paragraphs.
  const pattern =
    level === "block"
      ? new RegExp(`^ {0,3}${body}[ \\t]*(?:\\n|$)`)
      : new RegExp(`^${body}`);
  return {
    name,
    level,
    // A block tag never interrupts a paragraph, like block HTML.
    start: level === "block" ? () => -1 : (src) => src.indexOf(`<${tag}`),
    tokenize: (src) => {
      const match = pattern.exec(src);
      if (!match) return undefined;
      return {
        type: name,
        raw: match[0],
        attributes: readTagAttributes(match[1] ?? ""),
      } satisfies TagToken;
    },
  };
}

export const inlineTag = (name: string, tag: string) =>
  tagTokenizer(name, tag, "inline");

export const blockTag = (name: string, tag: string) =>
  tagTokenizer(name, tag, "block");

/** `name="value"` pairs for the non-empty values, escaped, in order. */
export function tagAttributes(
  pairs: ReadonlyArray<readonly [string, string]>,
): string {
  return pairs
    .filter(([, value]) => value !== "")
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join("");
}
