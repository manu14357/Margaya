import type { JSONContent, MarkdownTokenizer } from "@tiptap/core";
import { mergeAttributes, Node } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { liftTarget } from "@tiptap/pm/transform";

// A toggle: a summary line (its first paragraph) with blocks under it that
// fold away. Whether it is open is part of the document, so co-editors see
// the same state; read-only viewers fold it for themselves only.
//
// In markdown it is an HTML details element, which GitHub and most readers
// show as a collapsible section:
//   <details open>
//   <summary>The **summary** line</summary>
//
//   The blocks inside, as markdown.
//
//   </details>

export const TOGGLE_TOKEN = "toggleBlock";

const HEAD =
  /^ {0,3}<details(\s+open)?\s*>[ \t]*\n?[ \t]*<summary>([\s\S]*?)<\/summary>[ \t]*(?:\n|$)/;
const OPEN_LINE = /^[ \t]*<details(?:\s+open)?\s*>[ \t]*$/;
const CLOSE_LINE = /^[ \t]*<\/details>[ \t]*$/;

/**
 * `<details>` with a `<summary>` and lines up to its matching `</details>`
 * (nested toggles are counted). Without the summary or the closing line it
 * is not a toggle and is left to the parser.
 *
 * The bounded parser passes this tokenizer the whole remaining source (a
 * toggle holds blank lines); it is cheap at any other position, since it
 * returns at once unless the source starts with `<details`.
 */
export const toggleTokenizer: MarkdownTokenizer = {
  name: TOGGLE_TOKEN,
  level: "block",
  start: () => -1,
  tokenize: (src, _tokens, lexer) => {
    if (!/^ {0,3}<details/.test(src)) return undefined;
    const head = HEAD.exec(src);
    if (!head) return undefined;
    let position = head[0].length;
    let depth = 1;
    let bodyEnd = -1;
    while (position < src.length) {
      const newline = src.indexOf("\n", position);
      const end = newline === -1 ? src.length : newline + 1;
      const line = src.slice(position, newline === -1 ? src.length : newline);
      if (OPEN_LINE.test(line)) depth += 1;
      else if (CLOSE_LINE.test(line)) {
        depth -= 1;
        if (depth === 0) {
          bodyEnd = position;
          position = end;
          break;
        }
      }
      position = end;
    }
    if (bodyEnd < 0) return undefined;
    const body = src
      .slice(head[0].length, bodyEnd)
      .replace(/^(?:[ \t]*\n)+/, "")
      .replace(/\s+$/, "");
    return {
      type: TOGGLE_TOKEN,
      raw: src.slice(0, position),
      open: Boolean(head[1]),
      summary: lexer.inlineTokens((head[2] ?? "").trim()),
      tokens: body ? lexer.blockTokens(body) : [],
    };
  },
};

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    toggleBlock: {
      /** Wraps the selected blocks in a toggle (the first is its summary). */
      setToggleBlock: () => ReturnType;
      /** Opens or folds the toggle around the selection. */
      setToggleOpen: (open: boolean) => ReturnType;
    };
  }
}

function openAttribute(value: unknown): boolean {
  return value !== false && value !== "false";
}

export const ToggleBlock = Node.create({
  name: "toggleBlock",
  group: "block",
  content: "paragraph block*",
  defining: true,

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (element: HTMLElement) =>
          openAttribute(element.getAttribute("data-open")),
        renderHTML: (attributes: Record<string, unknown>) => ({
          "data-open": String(openAttribute(attributes.open)),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="toggle"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes({ "data-type": "toggle" }, HTMLAttributes),
      0,
    ];
  },

  markdownTokenName: TOGGLE_TOKEN,
  markdownTokenizer: toggleTokenizer,

  parseMarkdown: (token, helpers) => {
    const summary: JSONContent = {
      type: "paragraph",
      content: helpers.parseInline(
        (token as { summary?: typeof token.tokens }).summary ?? [],
      ),
    };
    if (!summary.content?.length) delete summary.content;
    const parse = helpers.parseBlockChildren ?? helpers.parseChildren;
    const children: JSONContent[] = parse(token.tokens ?? []);
    return helpers.createNode(
      "toggleBlock",
      { open: Boolean((token as { open?: boolean }).open) },
      [summary, ...children],
    );
  },

  renderMarkdown: (node, helpers) => {
    const [summary, ...children] = node.content ?? [];
    const head = openAttribute(node.attrs?.open)
      ? "<details open>"
      : "<details>";
    // A line break would end the summary line; it is written as a space.
    const summaryText = summary?.content
      ? helpers.renderChildren(summary.content).replace(/\s*\n\s*/g, " ")
      : "";
    const body = children
      .map(
        (child, index) =>
          helpers.renderChild?.(child, index + 1) ??
          helpers.renderChildren([child]),
      )
      .filter((part) => part !== "");
    const lines = [head, `<summary>${summaryText.trim()}</summary>`];
    if (body.length > 0) lines.push("", body.join("\n\n"), "");
    lines.push("</details>");
    return lines.join("\n");
  },

  addCommands() {
    return {
      setToggleBlock:
        () =>
        ({ commands }) =>
          commands.wrapIn(this.name, { open: true }),
      setToggleOpen:
        (open) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { open }),
    };
  },

  addKeyboardShortcuts() {
    return {
      // Enter at the end of a folded summary starts a new toggle below,
      // since a new line inside would be hidden.
      Enter: ({ editor }) => {
        const { state } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if ($from.depth < 2) return false;
        const toggle = $from.node(-1);
        if (toggle.type.name !== this.name || $from.index(-1) !== 0) {
          return false;
        }
        if (openAttribute(toggle.attrs.open)) return false;
        if ($from.parentOffset !== $from.parent.content.size) return false;
        const after = $from.after(-1);
        const next = this.type.create({ open: true }, [
          state.schema.nodes.paragraph.create(),
        ]);
        const tr = state.tr.insert(after, next);
        tr.setSelection(TextSelection.create(tr.doc, after + 2));
        editor.view.dispatch(tr.scrollIntoView());
        return true;
      },
      // Backspace at the start of the summary turns the toggle back into
      // plain blocks.
      Backspace: ({ editor }) => {
        const { state } = editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if ($from.depth < 2 || $from.parentOffset !== 0) return false;
        const toggle = $from.node(-1);
        if (toggle.type.name !== this.name || $from.index(-1) !== 0) {
          return false;
        }
        const start = $from.before(-1);
        const range = state.doc
          .resolve(start + 1)
          .blockRange(state.doc.resolve(start + toggle.nodeSize - 1));
        const target = range ? liftTarget(range) : null;
        if (!range || target === null || target === undefined) return false;
        editor.view.dispatch(state.tr.lift(range, target));
        return true;
      },
    };
  },
});

/** The parser's window for a toggle: the rest of the source (see above). */
export function toggleWindow(src: string): string | null {
  return /^ {0,3}<details/.test(src) ? src : null;
}
