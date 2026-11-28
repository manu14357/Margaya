import { TEXT_COLORS } from "@margaya/editor-schema";
import type { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Baseline,
  Bold,
  Braces,
  Code,
  FileText,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Highlighter,
  Italic,
  List,
  ListCollapse,
  ListOrdered,
  ListTodo,
  MessageSquareQuote,
  Minus,
  Paperclip,
  Pilcrow,
  Quote,
  Strikethrough,
  Table2,
  Underline,
} from "lucide-react";
import {
  pageAiSlashCommands,
  type StartPageAi,
} from "@/components/editor/ai/page-ai-slash";
import { calloutSlashCommand } from "@/components/editor/callout-slash-command";
import {
  colorLabel,
  highlightClass,
  textColorClass,
} from "@/components/editor/text-colors";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";
import type {
  SlashCommand,
  SlashCommandGroup,
} from "@/components/editor/use-slash-menu";
import { databaseSlashCommands } from "../page-database/database-slash-commands";

type Actions = {
  /** Opens the file picker; the upload replaces nothing (range deleted). */
  onFile: (editor: Editor) => void;
  /** Opens the page picker for the slash range. */
  onPageLink: (editor: Editor, range: EditorRange) => void;
  /** Starts an AI action; without it (AI unavailable) the AI group is hidden. */
  onAi?: StartPageAi;
};

/**
 * The page slash menu's groups, in display order. Every page feature adds
 * its commands to one of these by id; the menu shows them in this order.
 */
export const PAGE_SLASH_GROUPS = [
  { id: "basic", labelKey: "pages:editor.slash.groups.basic" },
  { id: "ai", labelKey: "pages:editor.slash.groups.ai" },
  { id: "list", labelKey: "pages:editor.slash.groups.list" },
  { id: "style", labelKey: "pages:editor.slash.groups.style" },
  { id: "align", labelKey: "pages:editor.slash.groups.align" },
  { id: "page", labelKey: "pages:editor.slash.groups.page" },
  { id: "content", labelKey: "pages:editor.slash.groups.content" },
  { id: "whiteboard", labelKey: "pages:editor.slash.groups.whiteboard" },
  { id: "date", labelKey: "pages:editor.slash.groups.date" },
  { id: "database", labelKey: "pages:editor.slash.groups.database" },
  { id: "actions", labelKey: "pages:editor.slash.groups.actions" },
] as const satisfies ReadonlyArray<{
  id: SlashCommandGroup;
  labelKey: string;
}>;

// The task editor's groups, for commands shared with it.
const LEGACY_GROUPS: Partial<Record<SlashCommandGroup, SlashCommandGroup>> = {
  text: "basic",
  lists: "list",
  insert: "content",
};

/** A page group's heading. */
export function pageSlashGroupLabel(
  t: TFunction,
  group: SlashCommandGroup,
): string {
  const entry = PAGE_SLASH_GROUPS.find((candidate) => candidate.id === group);
  return entry ? t(entry.labelKey) : "";
}

/** Moves commands written for the task editor's groups into the page's. */
export function withPageGroups(commands: SlashCommand[]): SlashCommand[] {
  return commands.map((command) => {
    const group = LEGACY_GROUPS[command.group];
    return group ? { ...command, group } : command;
  });
}

/**
 * Blocks a table cell can't hold sensibly: they need the page's width
 * (databases, boards, embeds, cards, nested tables) and come out squashed
 * in a cell. Their slash items hide while the cursor is in one.
 */
export const PAGE_WIDTH_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  "table",
  "database-table",
  "database-kanban",
  "database-calendar",
  "whiteboard-embed",
  "whiteboard-new",
  "synced-page",
  "embed",
  "bookmark",
  "mermaid",
  "ai-block",
]);

/** Whether the selection is inside a table cell or header cell. */
export function inTableCell(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === "tableCell" || name === "tableHeader") return true;
  }
  return false;
}

/** Hides the page-width-only commands inside a table cell. */
export function outsideTableCells(commands: SlashCommand[]): SlashCommand[] {
  return commands.map((command) => {
    if (!PAGE_WIDTH_ONLY_COMMANDS.has(command.id)) return command;
    const when = command.when;
    return {
      ...command,
      when: (editor: Editor) =>
        !inTableCell(editor) && (when ? when(editor) : true),
    };
  });
}

/** Whether the cursor's block takes an alignment (paragraphs and headings). */
function inAlignableBlock(editor: Editor): boolean {
  const name = editor.state.selection.$from.parent.type.name;
  return name === "paragraph" || name === "heading";
}

/**
 * The page editor's own slash commands: the Basic, List, Style and Align
 * groups, plus Table, File and Link to page. Labels reuse the task editor's
 * keys where they exist.
 */
export function pageSlashCommands(
  t: TFunction,
  { onFile, onPageLink, onAi }: Actions,
): SlashCommand[] {
  const heading =
    (level: 1 | 2 | 3 | 4 | 5 | 6) => (editor: Editor, range: EditorRange) =>
      editor.chain().focus().deleteRange(range).setHeading({ level }).run();

  const headingCommand = (
    level: 1 | 2 | 3 | 4 | 5 | 6,
    label: string,
    icon: SlashCommand["icon"],
  ): SlashCommand => ({
    id: `heading-${level}`,
    icon,
    label,
    group: "basic",
    shortcut: `Ctrl Alt ${level}`,
    aliases: [`h${level}`, "#".repeat(level)],
    search: "heading title",
    run: heading(level),
  });

  const textColors: SlashCommand[] = [
    {
      id: "text-color-default",
      label: t("pages:editor.slash.commands.text-color-default"),
      group: "style",
      swatchClassName: "margaya-text-color-default",
      search: "colour color default reset remove",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).unsetTextColor().run(),
    },
    ...TEXT_COLORS.map(
      (color): SlashCommand => ({
        id: `text-color-${color}`,
        label: t("pages:editor.slash.commands.text-color-item", {
          color: colorLabel(t, color),
        }),
        group: "style",
        swatchClassName: textColorClass(color),
        aliases: [color],
        search: "colour color text font",
        run: (editor, range) =>
          editor.chain().focus().deleteRange(range).setTextColor(color).run(),
      }),
    ),
  ];

  const highlights: SlashCommand[] = [
    {
      id: "highlight-none",
      label: t("pages:editor.slash.commands.highlight-none"),
      group: "style",
      swatchClassName: "margaya-highlight-none",
      search: "highlight background remove none reset",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).unsetHighlight().run(),
    },
    ...TEXT_COLORS.map(
      (color): SlashCommand => ({
        id: `highlight-${color}`,
        label: t("pages:editor.slash.commands.highlight-item", {
          color: colorLabel(t, color),
        }),
        group: "style",
        swatchClassName: highlightClass(color),
        aliases: [color],
        search: "highlight background marker colour color",
        run: (editor, range) =>
          editor.chain().focus().deleteRange(range).setHighlight(color).run(),
      }),
    ),
  ];

  const align =
    (value: "left" | "center" | "right") =>
    (editor: Editor, range: EditorRange) =>
      editor.chain().focus().deleteRange(range).setTextAlign(value).run();

  return [
    // Basic
    {
      id: "paragraph",
      icon: Pilcrow,
      label: t("tasks:detail.editor.slash.commands.paragraph"),
      group: "basic",
      shortcut: "Ctrl Alt 0",
      aliases: ["p"],
      search: "text paragraph normal plain",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).setParagraph().run(),
    },
    headingCommand(1, t("pages:editor.slash.commands.heading-1"), Heading1),
    headingCommand(2, t("pages:editor.slash.commands.heading-2"), Heading2),
    headingCommand(3, t("pages:editor.slash.commands.heading-3"), Heading3),
    {
      id: "other-headings",
      icon: Heading,
      label: t("pages:editor.slash.commands.other-headings"),
      group: "basic",
      search: "heading more smaller",
      children: [
        headingCommand(4, t("pages:editor.slash.commands.heading-4"), Heading4),
        headingCommand(5, t("pages:editor.slash.commands.heading-5"), Heading5),
        headingCommand(6, t("pages:editor.slash.commands.heading-6"), Heading6),
      ],
      run: () => {},
    },
    {
      id: "code-block",
      icon: Braces,
      label: t("tasks:detail.editor.slash.commands.code-block"),
      group: "basic",
      shortcut: "```",
      aliases: ["```", "pre"],
      search: "code snippet mermaid",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).setCodeBlock().run(),
    },
    {
      id: "blockquote",
      icon: Quote,
      label: t("tasks:detail.editor.slash.commands.blockquote"),
      group: "basic",
      shortcut: ">",
      aliases: [">"],
      search: "quote blockquote citation",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).setBlockquote().run(),
    },
    {
      id: "divider",
      icon: Minus,
      label: t("pages:editor.slash.commands.divider"),
      group: "basic",
      shortcut: "---",
      aliases: ["hr", "---"],
      search: "divider horizontal rule line separator",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
    },
    { ...calloutSlashCommand(t), group: "basic", icon: MessageSquareQuote },

    // List
    {
      id: "bullet-list",
      icon: List,
      label: t("tasks:detail.editor.slash.commands.bullet-list"),
      group: "list",
      shortcut: "-",
      aliases: ["ul", "-"],
      search: "list bullet bulleted unordered",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleBulletList().run(),
    },
    {
      id: "ordered-list",
      icon: ListOrdered,
      label: t("tasks:detail.editor.slash.commands.ordered-list"),
      group: "list",
      shortcut: "1.",
      aliases: ["ol", "1."],
      search: "list ordered numbered",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
    },
    {
      id: "task-list",
      icon: ListTodo,
      label: t("tasks:detail.editor.slash.commands.task-list"),
      group: "list",
      shortcut: "[]",
      aliases: ["todo", "[]"],
      search: "to-do checklist checkbox task list",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleTaskList().run(),
    },
    {
      id: "toggle",
      icon: ListCollapse,
      label: t("pages:editor.slash.commands.toggle"),
      group: "list",
      shortcut: ">>",
      aliases: ["details", "collapse", "fold"],
      search: "toggle list collapsible expand accordion",
      run: (editor, range) => {
        const wrapped = editor
          .chain()
          .focus()
          .deleteRange(range)
          .setToggleBlock()
          .run();
        if (!wrapped) {
          editor
            .chain()
            .focus()
            .insertContent({
              type: "toggleBlock",
              attrs: { open: true },
              content: [{ type: "paragraph" }],
            })
            .run();
        }
      },
    },

    // Style
    {
      id: "bold",
      search: "bold strong",
      icon: Bold,
      label: t("pages:editor.slash.commands.bold"),
      group: "style",
      shortcut: "Ctrl B",
      aliases: ["strong", "b"],
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleBold().run(),
    },
    {
      id: "italic",
      search: "italic emphasis",
      icon: Italic,
      label: t("pages:editor.slash.commands.italic"),
      group: "style",
      shortcut: "Ctrl I",
      aliases: ["emphasis", "i"],
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleItalic().run(),
    },
    {
      id: "underline",
      search: "underline",
      icon: Underline,
      label: t("pages:editor.slash.commands.underline"),
      group: "style",
      shortcut: "Ctrl U",
      aliases: ["u"],
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleUnderline().run(),
    },
    {
      id: "strike",
      icon: Strikethrough,
      label: t("pages:editor.slash.commands.strike"),
      group: "style",
      shortcut: "Ctrl Shift S",
      aliases: ["strikethrough", "~~"],
      search: "strike through cross out",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleStrike().run(),
    },
    {
      id: "inline-code",
      icon: Code,
      label: t("pages:editor.slash.commands.inline-code"),
      group: "style",
      shortcut: "Ctrl E",
      aliases: ["`", "monospace"],
      search: "inline code",
      run: (editor, range) =>
        editor.chain().focus().deleteRange(range).toggleCode().run(),
    },
    {
      id: "text-color",
      icon: Baseline,
      label: t("pages:editor.slash.commands.text-color"),
      group: "style",
      search: "colour color text font",
      children: textColors,
      run: () => {},
    },
    {
      id: "highlight",
      icon: Highlighter,
      label: t("pages:editor.slash.commands.highlight"),
      group: "style",
      search: "highlight background marker colour color",
      children: highlights,
      run: () => {},
    },

    // Align
    {
      id: "align-left",
      icon: AlignLeft,
      label: t("pages:editor.slash.commands.align-left"),
      group: "align",
      shortcut: "Ctrl Shift L",
      search: "align left alignment",
      when: inAlignableBlock,
      run: align("left"),
    },
    {
      id: "align-center",
      icon: AlignCenter,
      label: t("pages:editor.slash.commands.align-center"),
      group: "align",
      shortcut: "Ctrl Shift E",
      search: "align center centre middle alignment",
      when: inAlignableBlock,
      run: align("center"),
    },
    {
      id: "align-right",
      icon: AlignRight,
      label: t("pages:editor.slash.commands.align-right"),
      group: "align",
      shortcut: "Ctrl Shift R",
      search: "align right alignment",
      when: inAlignableBlock,
      run: align("right"),
    },

    // Page
    {
      id: "page-link",
      icon: FileText,
      label: t("pages:editor.slash.commands.page-link"),
      group: "page",
      aliases: ["[["],
      search: "page link wiki doc mention linked",
      run: (editor, range) => onPageLink(editor, range),
    },

    // Content & media
    {
      id: "table",
      icon: Table2,
      label: t("tasks:detail.editor.slash.commands.table"),
      group: "content",
      search: "table grid",
      run: (editor, range) =>
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertTable({ cols: 3, rows: 3 })
          .run(),
    },
    {
      id: "file",
      icon: Paperclip,
      label: t("tasks:detail.editor.slash.commands.file"),
      group: "content",
      search: "file attachment image photo picture upload",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).run();
        onFile(editor);
      },
    },
    ...databaseSlashCommands(t),
    ...(onAi ? pageAiSlashCommands(t, onAi) : []),
  ];
}
