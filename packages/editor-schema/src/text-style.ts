import type {
  JSONContent,
  MarkdownParseHelpers,
  MarkdownToken,
  MarkdownTokenizer,
} from "@tiptap/core";
import { Extension, Mark } from "@tiptap/core";
import { Heading } from "@tiptap/extension-heading";
import { Paragraph } from "@tiptap/extension-paragraph";

// Text colour, background highlight and text alignment.
//
// Colours are names from a fixed palette, never CSS values: the editor maps
// each name to a theme token, so a colour reads well in light and dark and a
// document can't carry arbitrary styles. In markdown a coloured run is a
// custom tag around its (still markdown) text:
//   <margaya-color color="red">**bold** red</margaya-color>
//   <margaya-highlight color="yellow">marked</margaya-highlight>
// Other markdown readers drop the unknown tags and keep the text.
//
// Alignment is a paragraph or heading attribute. In markdown it is an HTML
// comment on the line right above the block, which other readers hide:
//   <!-- margaya-align: center -->
//   # A centred heading

export const TEXT_COLORS = [
  "gray",
  "brown",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;

export type TextColor = (typeof TEXT_COLORS)[number];

/** The palette name, or null for anything that isn't one. */
export function textColor(value: unknown): TextColor | null {
  return TEXT_COLORS.includes(value as TextColor) ? (value as TextColor) : null;
}

/** Left is the default and is stored as no alignment. */
export const TEXT_ALIGNMENTS = ["left", "center", "right"] as const;

export type TextAlign = (typeof TEXT_ALIGNMENTS)[number];

/** The stored alignment: center, right, or null (left). */
export function textAlign(value: unknown): Exclude<TextAlign, "left"> | null {
  return value === "center" || value === "right" ? value : null;
}

/** The node types that take an alignment. */
export const ALIGNABLE_NODES = ["paragraph", "heading"] as const;

type ColorMarkName = "textColor" | "highlight";

const COLOR_TAGS: Record<ColorMarkName, string> = {
  textColor: "margaya-color",
  highlight: "margaya-highlight",
};

/**
 * `<tag color="name">…</tag>`, its inner text read as inline markdown. A mark
 * never nests in itself, so the first closing tag is the one. A stray opening
 * or closing tag (from overlapping marks) reads as nothing, so it never
 * shows up as literal text.
 */
function colorTokenizer(mark: ColorMarkName): MarkdownTokenizer {
  const tag = COLOR_TAGS[mark];
  const open = new RegExp(`^<${tag}(?:\\s+color="([a-z]*)")?\\s*>`);
  const stray = new RegExp(`^<\\/?${tag}\\b[^>]{0,40}>`);
  const close = `</${tag}>`;
  return {
    name: mark,
    level: "inline",
    start: (src: string) =>
      src.indexOf(`<${tag}`) >= 0 ? src.indexOf(`<${tag}`) : src.indexOf(close),
    tokenize: (src, _tokens, lexer) => {
      const head = open.exec(src);
      if (head) {
        const end = src.indexOf(close, head[0].length);
        if (end >= 0) {
          const inner = src.slice(head[0].length, end);
          return {
            type: mark,
            raw: src.slice(0, end + close.length),
            color: head[1] ?? "",
            tokens: lexer.inlineTokens(inner),
          };
        }
      }
      const loose = stray.exec(src);
      if (loose) return { type: mark, raw: loose[0], color: "", tokens: [] };
      return undefined;
    },
  };
}

function parseColor(mark: ColorMarkName) {
  return (token: MarkdownToken, helpers: MarkdownParseHelpers) => {
    const content = helpers.parseInline(token.tokens ?? []);
    const color = textColor((token as { color?: string }).color);
    if (!color) return content;
    return helpers.applyMark(mark, content, { color });
  };
}

function renderColor(mark: ColorMarkName) {
  return (
    node: { attrs?: Record<string, unknown> },
    helpers: { renderChildren: (node: never) => string },
  ) => {
    const color = textColor(node.attrs?.color);
    const content = helpers.renderChildren(node as never);
    if (!color) return content;
    const tag = COLOR_TAGS[mark];
    return `<${tag} color="${color}">${content}</${tag}>`;
  };
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      /** Colours the selected text (or what is typed next). */
      setTextColor: (color: TextColor) => ReturnType;
      unsetTextColor: () => ReturnType;
    };
    highlight: {
      /** Gives the selected text a background colour. */
      setHighlight: (color: TextColor) => ReturnType;
      unsetHighlight: () => ReturnType;
    };
    textAlign: {
      /** Aligns the selected paragraphs and headings; left clears it. */
      setTextAlign: (align: TextAlign) => ReturnType;
      unsetTextAlign: () => ReturnType;
    };
  }
}

function colorAttribute() {
  return {
    color: {
      default: null,
      parseHTML: (element: HTMLElement) =>
        textColor(element.getAttribute("data-color")),
      renderHTML: (attributes: Record<string, unknown>) => {
        const color = textColor(attributes.color);
        return color ? { "data-color": color } : {};
      },
    },
  };
}

export const TextColorMark = Mark.create({
  name: "textColor",

  addAttributes() {
    return colorAttribute();
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-type="text-color"]',
        getAttrs: (element) =>
          textColor((element as HTMLElement).getAttribute("data-color"))
            ? null
            : false,
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-type": "text-color", ...HTMLAttributes }, 0];
  },

  markdownTokenizer: colorTokenizer("textColor"),
  parseMarkdown: parseColor("textColor"),
  renderMarkdown: renderColor("textColor"),

  addCommands() {
    return {
      setTextColor:
        (color) =>
        ({ commands }) => {
          const value = textColor(color);
          return value
            ? commands.setMark(this.name, { color: value })
            : commands.unsetMark(this.name);
        },
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});

export const HighlightMark = Mark.create({
  name: "highlight",

  addAttributes() {
    return colorAttribute();
  },

  parseHTML() {
    return [
      {
        tag: 'mark[data-type="highlight"]',
        getAttrs: (element) =>
          textColor((element as HTMLElement).getAttribute("data-color"))
            ? null
            : false,
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["mark", { "data-type": "highlight", ...HTMLAttributes }, 0];
  },

  markdownTokenizer: colorTokenizer("highlight"),
  parseMarkdown: parseColor("highlight"),
  renderMarkdown: renderColor("highlight"),

  addCommands() {
    return {
      setHighlight:
        (color) =>
        ({ commands }) => {
          const value = textColor(color);
          return value
            ? commands.setMark(this.name, { color: value })
            : commands.unsetMark(this.name);
        },
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },
});

const ALIGN_MARKER =
  /^ {0,3}<!--\s*margaya-align:\s*(center|right)\s*-->[ \t]*\n/;

/** The comment written above an aligned block. */
export function alignMarker(align: unknown): string {
  const value = textAlign(align);
  return value ? `<!-- margaya-align: ${value} -->\n` : "";
}

export const ALIGN_TOKEN = "margayaAlign";

/**
 * The alignment comment and the block right below it. Only that one block
 * is taken; the rest of the source is left to the parser.
 */
const alignTokenizer: MarkdownTokenizer = {
  name: ALIGN_TOKEN,
  level: "block",
  start: () => -1,
  tokenize: (src, _tokens, lexer) => {
    const head = ALIGN_MARKER.exec(src);
    if (!head) return undefined;
    const blocks = lexer.blockTokens(src.slice(head[0].length));
    const first = blocks.find((token) => token.type !== "space");
    if (!first || blocks[0] !== first) {
      return { type: ALIGN_TOKEN, raw: head[0], align: null, tokens: [] };
    }
    return {
      type: ALIGN_TOKEN,
      raw: head[0] + first.raw,
      align: head[1],
      tokens: [first],
    };
  },
};

function parseAligned(
  token: MarkdownToken,
  helpers: MarkdownParseHelpers,
): JSONContent | JSONContent[] {
  // Not parseBlockChildren: the blank line after the block is the ordinary
  // separator, not an empty paragraph.
  const nodes: JSONContent[] = helpers.parseChildren(token.tokens ?? []);
  const align = textAlign((token as { align?: string }).align);
  const [first] = nodes;
  if (
    align &&
    first &&
    (ALIGNABLE_NODES as readonly string[]).includes(first.type ?? "")
  ) {
    first.attrs = { ...(first.attrs ?? {}), textAlign: align };
  }
  return nodes;
}

/**
 * The `textAlign` attribute on paragraphs and headings, its commands
 * (Mod+Shift+L, E, R) and its markdown comment.
 */
export const TextAlignment = Extension.create({
  name: "textAlign",

  markdownTokenName: ALIGN_TOKEN,
  markdownTokenizer: alignTokenizer,
  parseMarkdown: parseAligned,

  addGlobalAttributes() {
    return [
      {
        types: [...ALIGNABLE_NODES],
        attributes: {
          textAlign: {
            default: null,
            parseHTML: (element: HTMLElement) =>
              textAlign(
                element.getAttribute("data-text-align") ??
                  element.style?.textAlign,
              ),
            renderHTML: (attributes: Record<string, unknown>) => {
              const value = textAlign(attributes.textAlign);
              return value ? { "data-text-align": value } : {};
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setTextAlign:
        (align) =>
        ({ commands }) => {
          const value = textAlign(align);
          return ALIGNABLE_NODES.map((type) =>
            commands.updateAttributes(type, { textAlign: value }),
          ).some(Boolean);
        },
      unsetTextAlign:
        () =>
        ({ commands }) =>
          ALIGNABLE_NODES.map((type) =>
            commands.resetAttributes(type, "textAlign"),
          ).some(Boolean),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-l": () => this.editor.commands.setTextAlign("left"),
      "Mod-Shift-e": () => this.editor.commands.setTextAlign("center"),
      "Mod-Shift-r": () => this.editor.commands.setTextAlign("right"),
    };
  },
});

type RenderMarkdown = (
  node: JSONContent,
  helpers: never,
  context: never,
) => string;

function withAlignMarker(render: RenderMarkdown | undefined | null) {
  return (node: JSONContent, helpers: never, context: never) => {
    const body = render?.(node, helpers, context) ?? "";
    // A list item's text has no line of its own for the comment, so an
    // aligned list item keeps its alignment in the document only.
    const parent = (context as { parentType?: string } | undefined)?.parentType;
    if (!body || parent === "listItem" || parent === "taskItem") return body;
    return alignMarker(node.attrs?.textAlign) + body;
  };
}

/** The paragraph, writing its alignment comment. */
export const AlignedParagraph = Paragraph.extend({
  renderMarkdown(node, helpers, context) {
    return withAlignMarker((this as { parent?: RenderMarkdown }).parent)(
      node,
      helpers as never,
      context as never,
    );
  },
});

/** Headings 1-6, writing their alignment comment. */
export const AlignedHeading = Heading.extend({
  renderMarkdown(node, helpers, context) {
    return withAlignMarker((this as { parent?: RenderMarkdown }).parent)(
      node,
      helpers as never,
      context as never,
    );
  },
}).configure({ levels: [1, 2, 3, 4, 5, 6] });

/** Whether a mark's attributes are valid (unknown colours are dropped). */
export function isValidColorMark(mark: {
  type?: string;
  attrs?: Record<string, unknown>;
}): boolean {
  if (mark.type !== "textColor" && mark.type !== "highlight") return true;
  return textColor(mark.attrs?.color) !== null;
}
