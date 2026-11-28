import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import {
  Braces,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  List,
  ListCollapse,
  ListOrdered,
  ListTodo,
  type LucideIcon,
  MessageSquareQuote,
  Pilcrow,
  Quote,
} from "lucide-react";
import { topBlockAt } from "./block-commands";

// "Turn into": changes a top-level text block (or a list, quote, callout or
// toggle of text blocks) into another kind, keeping its text and inline
// formatting. One transaction chain, so collaboration syncs it like typing.

export type BlockKind =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "heading4"
  | "heading5"
  | "heading6"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "toggleBlock"
  | "blockquote"
  | "codeBlock"
  | "callout";

type BlockKindDefinition = {
  id: BlockKind;
  icon: LucideIcon;
  labelKey: string;
};

export const BLOCK_KINDS: readonly BlockKindDefinition[] = [
  {
    id: "paragraph",
    icon: Pilcrow,
    labelKey: "tasks:detail.editor.slash.commands.paragraph",
  },
  {
    id: "heading1",
    icon: Heading1,
    labelKey: "pages:editor.slash.commands.heading-1",
  },
  {
    id: "heading2",
    icon: Heading2,
    labelKey: "pages:editor.slash.commands.heading-2",
  },
  {
    id: "heading3",
    icon: Heading3,
    labelKey: "pages:editor.slash.commands.heading-3",
  },
  {
    id: "heading4",
    icon: Heading4,
    labelKey: "pages:editor.slash.commands.heading-4",
  },
  {
    id: "heading5",
    icon: Heading5,
    labelKey: "pages:editor.slash.commands.heading-5",
  },
  {
    id: "heading6",
    icon: Heading6,
    labelKey: "pages:editor.slash.commands.heading-6",
  },
  {
    id: "bulletList",
    icon: List,
    labelKey: "tasks:detail.editor.slash.commands.bullet-list",
  },
  {
    id: "orderedList",
    icon: ListOrdered,
    labelKey: "tasks:detail.editor.slash.commands.ordered-list",
  },
  {
    id: "taskList",
    icon: ListTodo,
    labelKey: "tasks:detail.editor.slash.commands.task-list",
  },
  {
    id: "toggleBlock",
    icon: ListCollapse,
    labelKey: "pages:editor.slash.commands.toggle",
  },
  {
    id: "blockquote",
    icon: Quote,
    labelKey: "tasks:detail.editor.slash.commands.blockquote",
  },
  {
    id: "codeBlock",
    icon: Braces,
    labelKey: "tasks:detail.editor.slash.commands.code-block",
  },
  {
    id: "callout",
    icon: MessageSquareQuote,
    labelKey: "tasks:detail.editor.slash.commands.callout",
  },
];

const CONVERTIBLE = new Set([
  "paragraph",
  "heading",
  "bulletList",
  "orderedList",
  "taskList",
  "blockquote",
  "codeBlock",
  "callout",
  "toggleBlock",
]);

/** The kind of a top-level block, or null when it isn't one of them. */
export function blockKind(node: ProseMirrorNode): BlockKind | null {
  const name = node.type.name;
  if (name === "heading") {
    const level = Number(node.attrs.level);
    return level >= 1 && level <= 6 ? (`heading${level}` as BlockKind) : null;
  }
  return CONVERTIBLE.has(name) ? (name as BlockKind) : null;
}

/** Whether the block can turn into another kind (text blocks and their wrappers). */
export function canTurnInto(node: ProseMirrorNode): boolean {
  if (!CONVERTIBLE.has(node.type.name)) return false;
  if (node.isTextblock) return true;
  let onlyText = true;
  node.descendants((child) => {
    if (!onlyText) return false;
    if (child.isTextblock) return false;
    if (child.isBlock && !CONVERTIBLE.has(child.type.name)) {
      const name = child.type.name;
      if (name !== "listItem" && name !== "taskItem") onlyText = false;
    }
    return true;
  });
  return onlyText;
}

/** The kinds this editor's schema has (the task editor has no toggles). */
export function availableBlockKinds(editor: Editor): BlockKindDefinition[] {
  const { nodes } = editor.schema;
  const levels = (
    editor.extensionManager.extensions.find((ext) => ext.name === "heading")
      ?.options as { levels?: number[] } | undefined
  )?.levels ?? [1, 2, 3];
  return BLOCK_KINDS.filter((kind) => {
    if (kind.id.startsWith("heading")) {
      return (
        Boolean(nodes.heading) && levels.includes(Number(kind.id.slice(7)))
      );
    }
    return Boolean(nodes[kind.id]);
  });
}

/**
 * Turns the top-level block at `pos` into `kind`. A code block's lines become
 * paragraphs first, and several text blocks turning into code join as lines.
 */
export function turnBlockInto(
  editor: Editor,
  pos: number,
  kind: BlockKind,
): boolean {
  if (!editor.isEditable || editor.isDestroyed) return false;
  const block = topBlockAt(editor.state.doc, pos);
  if (!block || !canTurnInto(block.node)) return false;
  if (blockKind(block.node) === kind) return true;
  const { schema } = editor.state;
  const { view } = editor;
  const start = block.pos;
  const end = block.pos + block.node.nodeSize;

  if (kind === "codeBlock") {
    const text = block.node.textBetween(0, block.node.content.size, "\n");
    const code = schema.nodes.codeBlock?.create(
      null,
      text ? schema.text(text) : null,
    );
    if (!code) return false;
    const tr = editor.state.tr.replaceWith(start, end, code);
    tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1)));
    view.dispatch(tr.scrollIntoView());
    view.focus();
    return true;
  }

  let blockEnd = end;
  if (block.node.type.name === "codeBlock") {
    const paragraphs = block.node.textContent
      .split("\n")
      .map((line) =>
        schema.nodes.paragraph.create(null, line ? schema.text(line) : null),
      );
    const tr = editor.state.tr.replaceWith(start, end, paragraphs);
    view.dispatch(tr);
    blockEnd =
      start + paragraphs.reduce((size, node) => size + node.nodeSize, 0);
  }

  const { doc } = editor.state;
  const selection = TextSelection.between(
    doc.resolve(start + 1),
    doc.resolve(Math.max(start + 1, blockEnd - 1)),
  );
  view.dispatch(editor.state.tr.setSelection(selection));

  const chain = editor.chain().focus().clearNodes();
  switch (kind) {
    case "paragraph":
      return chain.run();
    case "bulletList":
      return chain.toggleBulletList().run();
    case "orderedList":
      return chain.toggleOrderedList().run();
    case "taskList":
      return chain.toggleTaskList().run();
    case "blockquote":
      return chain.setBlockquote().run();
    case "callout":
      return chain.setCallout().run();
    case "toggleBlock":
      return chain.setToggleBlock().run();
    default: {
      const level = Number(kind.slice(7)) as 1 | 2 | 3 | 4 | 5 | 6;
      return chain.setHeading({ level }).run();
    }
  }
}
