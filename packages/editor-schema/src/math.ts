import type { MarkdownTokenizer } from "@tiptap/core";
import { Node } from "@tiptap/core";

// Maths in TeX notation. An equation block is `$$` on its own lines around
// the source; inline maths is `$…$` inside a paragraph. The inline form
// follows the usual dollar rules so prices and shell variables stay text:
// the opening `$` is followed by a non-space, the closing `$` follows a
// non-space and is not followed by a digit, and `\$` is a literal dollar.

export const MATH_MAX_LENGTH = 4_000;

function latexOf(value: unknown): string {
  return typeof value === "string" ? value.slice(0, MATH_MAX_LENGTH) : "";
}

// A blank line would end the block when the markdown is read back, and it
// means nothing in TeX maths, so it is dropped.
function blockSource(latex: string): string {
  return latex
    .split("\n")
    .filter((line) => line.trim() !== "")
    .join("\n");
}

/** `$$` lines around the source (an empty block is `$$` twice). */
export function mathBlockMarkdown(latex: unknown): string {
  const source = blockSource(latexOf(latex));
  return source ? `$$\n${source}\n$$` : "$$\n$$";
}

/** `$source$` on one line, with any bare `$` escaped; "" when empty. */
export function mathInlineMarkdown(latex: unknown): string {
  const source = latexOf(latex)
    .replace(/\s*\n\s*/g, " ")
    .trim()
    .replace(/(?<!\\)\$/g, "\\$");
  return source ? `$${source}$` : "";
}

const FENCE = /^ {0,3}\$\$[ \t]*$/;
const ONE_LINE = /^ {0,3}\$\$(?!\$)(.*?\S.*?)\$\$[ \t]*$/;

/**
 * `$$` alone on a line, the source, and `$$` alone on a line; or
 * `$$ source $$` alone on one line.
 */
export const mathBlockTokenizer: MarkdownTokenizer = {
  name: "mathBlock",
  level: "block",
  start: () => -1,
  tokenize: (src) => {
    const lines = src.split("\n");
    const first = lines[0] ?? "";
    const single = ONE_LINE.exec(first);
    if (single) {
      const raw = lines.length > 1 ? `${first}\n` : first;
      return { type: "mathBlock", raw, latex: (single[1] ?? "").trim() };
    }
    if (!FENCE.test(first)) return undefined;
    for (let index = 1; index < lines.length; index++) {
      if (!FENCE.test(lines[index] ?? "")) continue;
      const taken = lines.slice(0, index + 1).join("\n");
      const raw = index + 1 < lines.length ? `${taken}\n` : taken;
      return {
        type: "mathBlock",
        raw,
        latex: lines.slice(1, index).join("\n"),
      };
    }
    return undefined;
  },
};

const INLINE_DOUBLE = /^\$\$(?![\s$])((?:\\[\s\S]|[^\\$\n])+?)(?<!\s)\$\$/;
const INLINE_SINGLE = /^\$(?![\s$])((?:\\[\s\S]|[^\\$\n])+?)(?<!\s)\$(?!\d)/;

/** `$…$` (or `$$…$$` inside a sentence) as inline maths. */
export const mathInlineTokenizer: MarkdownTokenizer = {
  name: "mathInline",
  level: "inline",
  start: (src) => src.search(/(?<!\\)\$/),
  tokenize: (src) => {
    const match = INLINE_DOUBLE.exec(src) ?? INLINE_SINGLE.exec(src);
    if (!match) return undefined;
    return { type: "mathInline", raw: match[0], latex: match[1] ?? "" };
  },
};

/** An equation on a line of its own, shown as display maths. */
export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (element: HTMLElement) =>
          latexOf(element.getAttribute("data-latex") ?? ""),
        renderHTML: (attributes: Record<string, unknown>) => ({
          "data-latex": latexOf(attributes.latex),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="math-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "div",
      { ...HTMLAttributes, "data-type": "math-block" },
      latexOf(node.attrs.latex),
    ];
  },

  renderText({ node }) {
    return latexOf(node.attrs.latex);
  },

  markdownTokenizer: mathBlockTokenizer,

  parseMarkdown: (token) => ({
    type: "mathBlock",
    attrs: { latex: latexOf(token.latex) },
  }),

  renderMarkdown: (node) => mathBlockMarkdown(node.attrs?.latex),
});

/** Maths inside a line of text. */
export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
        parseHTML: (element: HTMLElement) =>
          latexOf(element.getAttribute("data-latex") ?? ""),
        renderHTML: (attributes: Record<string, unknown>) => ({
          "data-latex": latexOf(attributes.latex),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="math-inline"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "span",
      { ...HTMLAttributes, "data-type": "math-inline" },
      latexOf(node.attrs.latex),
    ];
  },

  renderText({ node }) {
    return latexOf(node.attrs.latex);
  },

  markdownTokenizer: mathInlineTokenizer,

  parseMarkdown: (token) => ({
    type: "mathInline",
    // `\$` stays as written: in TeX it is the literal dollar.
    attrs: { latex: latexOf(token.latex) },
  }),

  renderMarkdown: (node) => mathInlineMarkdown(node.attrs?.latex),
});
