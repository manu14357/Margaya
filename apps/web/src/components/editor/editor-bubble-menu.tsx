import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import type { LucideIcon } from "lucide-react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  Braces,
  Code,
  Columns3,
  Grid2x2X,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  MessageSquarePlus,
  PanelTop,
  Quote,
  Rows3,
  Strikethrough,
  Table2,
  Underline as UnderlineIcon,
  UnfoldHorizontal,
} from "lucide-react";
import { Fragment, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { EditorAiBubbleButton } from "./ai/editor-ai-menu";
import type { EditorAi } from "./ai/use-editor-ai";
import {
  activeTableAt,
  clearActiveTable,
  moveSelectionLine,
  tableAtSelection,
  toggleTableFullWidth,
} from "./extensions/table-tools";
import { hasFormattableSelection } from "./text-bubble-visibility";
import TextColorMenu from "./text-color-menu";
import TextStyleMenu, { currentTextStyle } from "./text-style-menu";

// Kept off the screen edge on a phone, where the bar is nearly full width.
const TEXT_BUBBLE_OPTIONS = { shift: { padding: 8 } };

const TEXT_BUBBLE_KEY = "margaya-text-bubble";
const TABLE_BUBBLE_KEY = "margaya-table-bubble";

// The table bar sits under the table, in the room the editor reserves
// there (`is-table-active`), so it never covers the row and column grips or
// the cells. A table taller than the screen keeps it pinned in view.
const TABLE_BUBBLE_OPTIONS = {
  placement: "bottom-start" as const,
  offset: 6,
  flip: false,
  shift: { padding: 8, crossAxis: true },
  hide: true,
};

const PAGE_MARK_LABELS: Record<string, string> = {
  bold: "pages:toolbar.bold",
  italic: "pages:toolbar.italic",
  underline: "pages:toolbar.underline",
  strike: "pages:toolbar.strike",
  code: "pages:toolbar.inlineCode",
};

type BubbleButton = {
  key: string;
  Icon: LucideIcon;
  isActive?: boolean;
  destructive?: boolean;
  title?: string;
  onClick: () => void;
};

function BubbleButtons({
  groups,
  iconClassName = "size-3.5",
}: {
  groups: BubbleButton[][];
  iconClassName?: string;
}) {
  return groups.map((group, index) => (
    <Fragment key={group[0]?.key ?? index}>
      {index > 0 && <span className="margaya-tiptap-bubble-separator" />}
      {group.map(({ key, Icon, isActive, destructive, title, onClick }) => (
        <Button
          key={key}
          type="button"
          variant="ghost"
          size="xs"
          title={title}
          aria-label={title}
          // Keeps focus (and the cursor) in the editor while clicking.
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "margaya-tiptap-bubble-btn",
            isActive && "bg-accent text-accent-foreground",
            destructive && "text-destructive",
          )}
          onClick={onClick}
        >
          <Icon className={iconClassName} />
        </Button>
      ))}
    </Fragment>
  ));
}

/** Focus is on a control inside one of the editor's blocks, not its text. */
function focusInsideBlock(dom: HTMLElement): boolean {
  const active = dom.ownerDocument.activeElement;
  return Boolean(active) && active !== dom && dom.contains(active);
}

// Module-level on purpose: the menus re-send their options whenever these
// change identity, and this component re-renders on every transaction, so
// inline callbacks would dispatch a transaction per render, forever.
type ShouldShowArgs = {
  editor: Editor;
  view: { dom: HTMLElement };
  state: Editor["state"];
  from: number;
  to: number;
};

function shouldShowTextBubble({ editor, view, from, to }: ShouldShowArgs) {
  if (focusInsideBlock(view.dom)) return false;
  if (editor.isActive("embedBlock")) return false;
  if (editor.isActive("image")) return false;
  if (editor.isEmpty) return false;
  return hasFormattableSelection(editor.state, from, to);
}

/** The table bar's anchor: the whole table, not the cursor. */
function tableReference(this: { editor?: Editor }) {
  const editor = this?.editor;
  if (!editor || editor.isDestroyed) return null;
  const found = tableAtSelection(editor.state);
  if (!found) return null;
  const dom = editor.view.nodeDOM(found.pos);
  if (!(dom instanceof HTMLElement)) return null;
  return {
    getBoundingClientRect: () => dom.getBoundingClientRect(),
    getClientRects: () => [dom.getBoundingClientRect()],
  };
}

function shouldShowTableBubble({ editor, state }: ShouldShowArgs) {
  return editor.isEditable && activeTableAt(state) !== null;
}

/**
 * The formatting bubble over a text selection and the table bubble inside a
 * table, as in the task description editor. The page variant leads with a
 * "Text ▾" turn-into menu, then link, then the marks.
 */
export default function EditorBubbleMenu({
  editor,
  onSetLink,
  variant = "default",
  ai,
  onComment,
}: {
  editor: Editor;
  onSetLink: () => void;
  variant?: "default" | "page";
  /** Editor block AI; leads the selection bubble when given. */
  ai?: EditorAi;
  /** Page comments: starts a thread on the selected text. */
  onComment?: () => void;
}) {
  const { t } = useTranslation();
  // Re-render on every transaction so the active marks stay current.
  useEditorState({ editor, selector: (context) => context.transactionNumber });
  const chain = () => editor.chain().focus();

  // Focus moving from the text into a control inside a block (a database
  // cell, an embed's field) blurs the editor, but the menus' own blur check
  // counts anything inside the editor as "still here". Hide them then.
  useEffect(() => {
    const onBlur = ({ event }: { event: FocusEvent }) => {
      const next = event.relatedTarget;
      const { dom } = editor.view;
      if (!(next instanceof Node) || next === dom || !dom.contains(next))
        return;
      for (const key of [TEXT_BUBBLE_KEY, TABLE_BUBBLE_KEY]) {
        editor.view.dispatch(editor.state.tr.setMeta(key, "hide"));
      }
    };
    editor.on("blur", onBlur);
    return () => {
      editor.off("blur", onBlur);
    };
  }, [editor]);

  const formatting: BubbleButton[][] = [
    [
      {
        key: "heading",
        Icon: Heading2,
        isActive: editor.isActive("heading", { level: 2 }),
        onClick: () => chain().toggleHeading({ level: 2 }).run(),
      },
      {
        key: "bullet",
        Icon: List,
        isActive: editor.isActive("bulletList"),
        onClick: () => chain().toggleBulletList().run(),
      },
      {
        key: "todo",
        Icon: ListTodo,
        isActive: editor.isActive("taskList"),
        onClick: () => chain().toggleTaskList().run(),
      },
      {
        key: "ordered",
        Icon: ListOrdered,
        isActive: editor.isActive("orderedList"),
        onClick: () => chain().toggleOrderedList().run(),
      },
      {
        key: "quote",
        Icon: Quote,
        isActive: editor.isActive("blockquote"),
        onClick: () => chain().toggleBlockquote().run(),
      },
      {
        key: "code-block",
        Icon: Braces,
        isActive: editor.isActive("codeBlock"),
        onClick: () => chain().toggleCodeBlock().run(),
      },
      {
        key: "table",
        Icon: Table2,
        onClick: () => chain().insertTable({ cols: 3, rows: 3 }).run(),
      },
    ],
    [
      {
        key: "bold",
        Icon: Bold,
        isActive: editor.isActive("bold"),
        onClick: () => chain().toggleBold().run(),
      },
      {
        key: "italic",
        Icon: Italic,
        isActive: editor.isActive("italic"),
        onClick: () => chain().toggleItalic().run(),
      },
      {
        key: "underline",
        Icon: UnderlineIcon,
        isActive: editor.isActive("underline"),
        onClick: () => chain().toggleUnderline().run(),
      },
      {
        key: "strike",
        Icon: Strikethrough,
        isActive: editor.isActive("strike"),
        onClick: () => chain().toggleStrike().run(),
      },
      {
        key: "code",
        Icon: Code,
        isActive: editor.isActive("code"),
        onClick: () => chain().toggleCode().run(),
      },
      {
        key: "link",
        Icon: Link2,
        isActive: editor.isActive("link"),
        onClick: onSetLink,
      },
    ],
  ];

  const isPage = variant === "page";
  const [, marks] = formatting;
  const pageMarks: BubbleButton[] = (marks ?? [])
    .filter((button) => button.key !== "link")
    .map((button) => ({
      ...button,
      title: t(PAGE_MARK_LABELS[button.key] ?? ""),
    }));
  const pageLink: BubbleButton = {
    key: "link",
    Icon: Link2,
    isActive: editor.isActive("link"),
    title: t("pages:toolbar.link"),
    onClick: onSetLink,
  };
  const bubbleClass = cn("margaya-tiptap-bubble", isPage && "is-page");

  const table: BubbleButton[][] = [
    [
      {
        key: "col-before",
        Icon: BetweenVerticalStart,
        title: t("tasks:editor.table.addColumnBefore", {
          defaultValue: "Insert column left",
        }),
        onClick: () => chain().addColumnBefore().run(),
      },
      {
        key: "col-after",
        Icon: BetweenVerticalEnd,
        title: t("tasks:editor.table.addColumnAfter", {
          defaultValue: "Insert column right",
        }),
        onClick: () => chain().addColumnAfter().run(),
      },
      {
        key: "col-delete",
        Icon: Columns3,
        destructive: true,
        title: t("tasks:editor.table.deleteColumn", {
          defaultValue: "Delete column",
        }),
        onClick: () => chain().deleteColumn().run(),
      },
    ],
    [
      {
        key: "row-before",
        Icon: BetweenHorizontalStart,
        title: t("tasks:editor.table.addRowBefore", {
          defaultValue: "Insert row above",
        }),
        onClick: () => chain().addRowBefore().run(),
      },
      {
        key: "row-after",
        Icon: BetweenHorizontalEnd,
        title: t("tasks:editor.table.addRowAfter", {
          defaultValue: "Insert row below",
        }),
        onClick: () => chain().addRowAfter().run(),
      },
      {
        key: "row-delete",
        Icon: Rows3,
        destructive: true,
        title: t("tasks:editor.table.deleteRow", {
          defaultValue: "Delete row",
        }),
        onClick: () => chain().deleteRow().run(),
      },
    ],
    [
      {
        key: "row-up",
        Icon: ArrowUp,
        title: t("tasks:editor.table.moveRowUp"),
        onClick: () => moveSelectionLine(editor, "up"),
      },
      {
        key: "row-down",
        Icon: ArrowDown,
        title: t("tasks:editor.table.moveRowDown"),
        onClick: () => moveSelectionLine(editor, "down"),
      },
      {
        key: "col-left",
        Icon: ArrowLeft,
        title: t("tasks:editor.table.moveColumnLeft"),
        onClick: () => moveSelectionLine(editor, "left"),
      },
      {
        key: "col-right",
        Icon: ArrowRight,
        title: t("tasks:editor.table.moveColumnRight"),
        onClick: () => moveSelectionLine(editor, "right"),
      },
    ],
    [
      {
        key: "header-row",
        Icon: PanelTop,
        title: t("tasks:editor.table.toggleHeaderRow"),
        onClick: () => chain().toggleHeaderRow().run(),
      },
      ...(isPage
        ? [
            {
              key: "full-width",
              Icon: UnfoldHorizontal,
              isActive: Boolean(
                tableAtSelection(editor.state)?.node.attrs.fullWidth,
              ),
              title: t("tasks:editor.table.fullWidth"),
              onClick: () => {
                toggleTableFullWidth(editor);
              },
            },
          ]
        : []),
    ],
    [
      {
        key: "table-delete",
        Icon: Grid2x2X,
        destructive: true,
        title: t("tasks:editor.table.deleteTable", {
          defaultValue: "Delete table",
        }),
        onClick: () => chain().deleteTable().run(),
      },
    ],
  ];

  return (
    <>
      <BubbleMenu
        editor={editor}
        pluginKey={TEXT_BUBBLE_KEY}
        className={bubbleClass}
        options={TEXT_BUBBLE_OPTIONS}
        shouldShow={shouldShowTextBubble}
      >
        {ai && (
          <>
            <EditorAiBubbleButton editor={editor} ai={ai} />
            <span className="margaya-tiptap-bubble-separator" />
          </>
        )}
        {isPage ? (
          <>
            <TextStyleMenu editor={editor} current={currentTextStyle(editor)} />
            <TextColorMenu editor={editor} />
            <span className="margaya-tiptap-bubble-separator" />
            <BubbleButtons
              groups={[
                [pageLink],
                pageMarks,
                ...(onComment
                  ? [
                      [
                        {
                          key: "comment",
                          Icon: MessageSquarePlus,
                          title: t("common:commentThreads.commentOnSelection"),
                          onClick: onComment,
                        },
                      ],
                    ]
                  : []),
              ]}
              iconClassName="size-4"
            />
          </>
        ) : (
          <BubbleButtons groups={formatting} />
        )}
      </BubbleMenu>
      <BubbleMenu
        editor={editor}
        pluginKey={TABLE_BUBBLE_KEY}
        className={cn(bubbleClass, "is-table")}
        options={TABLE_BUBBLE_OPTIONS}
        getReferencedVirtualElement={tableReference}
        shouldShow={shouldShowTableBubble}
        role="toolbar"
        aria-label={t("tasks:editor.table.toolbar")}
        onBlur={(event) => {
          // Tabbing out of the bar (not back into the editor) ends it.
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next))
            return;
          if (next === editor.view.dom) return;
          clearActiveTable(editor);
          editor.view.dispatch(
            editor.state.tr.setMeta(TABLE_BUBBLE_KEY, "hide"),
          );
        }}
      >
        <BubbleButtons groups={table} />
      </BubbleMenu>
    </>
  );
}
