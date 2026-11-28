import type { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  CalendarDays,
  CalendarMinus,
  CalendarPlus,
  CalendarSearch,
  CopyPlus,
  FilePlus,
  Film,
  ImageIcon,
  Link,
  ListChecks,
  Radical,
  Sigma,
  Trash2,
  Workflow,
} from "lucide-react";
import {
  type BlockCommand,
  runBlockCommand,
} from "@/components/editor/block-commands";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";
import type { SlashCommand } from "@/components/editor/use-slash-menu";
import { dayFromToday } from "@/lib/pages/date-chip";
import { insertDateChip } from "./extensions/date-chip";
import { editNewMath } from "./extensions/math-nodes";

export type PageInsertActions = {
  /** Creates a sub-page of this page and links it where the slash was. */
  onNewSubpage: (editor: Editor, range: EditorRange) => void;
  /** Opens the task picker for the slash range. */
  onTaskLink: (editor: Editor, range: EditorRange) => void;
  /** Opens the image file picker (the slash range is already deleted). */
  onImage: (editor: Editor) => void;
  /** Asks for a link and inserts its card (the slash range is deleted). */
  onBookmark: (editor: Editor) => void;
  /** Asks for a video or audio link to embed (the slash range is deleted). */
  onEmbed: (editor: Editor) => void;
  /** Copies a link to the block at `pos`. */
  onCopyBlockLink: (editor: Editor, pos: number) => void;
};

const MERMAID_SAMPLE = "graph TD\n  A[Start] --> B[Finish]";

/**
 * Inserting a block leaves the cursor after it; select the new diagram's
 * sample instead so typing replaces it rather than landing below.
 */
function selectNewMermaidSample(editor: Editor, near: number) {
  const { doc } = editor.state;
  let from = -1;
  let to = -1;
  doc.nodesBetween(
    Math.max(0, near - 2),
    Math.min(doc.content.size, near + MERMAID_SAMPLE.length + 4),
    (node, pos) => {
      if (from >= 0) return false;
      if (
        node.type.name === "codeBlock" &&
        node.attrs.language === "mermaid" &&
        node.textContent === MERMAID_SAMPLE
      ) {
        from = pos + 1;
        to = pos + 1 + node.content.size;
        return false;
      }
      return true;
    },
  );
  if (from >= 0) editor.commands.setTextSelection({ from, to });
}

function deleteThen(run: (editor: Editor) => void) {
  return (editor: Editor, range: EditorRange) => {
    editor.chain().focus().deleteRange(range).run();
    run(editor);
  };
}

function blockAction(command: BlockCommand) {
  return (editor: Editor, range: EditorRange) => {
    editor.chain().focus().deleteRange(range).run();
    runBlockCommand(editor, command, range.from);
  };
}

/**
 * The Page, Content & media, Date and Actions groups of the page slash
 * menu: links to pages and tasks, media and cards, maths, dates, and
 * commands on the current block.
 */
export function pageInsertSlashCommands(
  t: TFunction,
  actions: PageInsertActions,
): SlashCommand[] {
  const date = (days: number) => (editor: Editor, range: EditorRange) =>
    insertDateChip(editor, range, dayFromToday(days));

  return [
    {
      id: "new-subpage",
      icon: FilePlus,
      label: t("pages:editor.slash.commands.new-subpage"),
      group: "page",
      aliases: ["subpage", "child page", "new page", "doc"],
      search: "page create new sub child nested",
      run: (editor, range) => actions.onNewSubpage(editor, range),
    },
    {
      id: "task-link",
      icon: ListChecks,
      label: t("pages:editor.slash.commands.task-link"),
      group: "page",
      aliases: ["task", "issue", "mention task"],
      search: "task link issue reference",
      run: (editor, range) => actions.onTaskLink(editor, range),
    },
    {
      id: "image",
      icon: ImageIcon,
      label: t("pages:editor.slash.commands.image"),
      group: "content",
      aliases: ["picture", "photo", "img"],
      search: "image picture photo upload",
      run: deleteThen(actions.onImage),
    },
    {
      id: "bookmark",
      icon: Bookmark,
      label: t("pages:editor.slash.commands.bookmark"),
      group: "content",
      aliases: ["link card", "web", "url", "preview"],
      search: "bookmark link card preview web url",
      run: deleteThen(actions.onBookmark),
    },
    {
      id: "embed",
      icon: Film,
      label: t("pages:editor.slash.commands.embed"),
      group: "content",
      aliases: ["video", "audio", "media"],
      search: "embed video audio media player",
      run: deleteThen(actions.onEmbed),
    },
    {
      id: "equation",
      icon: Sigma,
      label: t("pages:editor.slash.commands.equation"),
      group: "content",
      aliases: ["math", "latex", "tex", "formula", "$$"],
      search: "equation math maths latex tex formula katex block",
      run: (editor, range) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({ type: "mathBlock", attrs: { latex: "" } })
          .run();
        editNewMath(editor, "mathBlock");
      },
    },
    {
      id: "inline-equation",
      icon: Radical,
      label: t("pages:editor.slash.commands.inline-equation"),
      group: "content",
      aliases: ["inline math", "latex", "$"],
      search: "inline equation math maths latex tex formula",
      run: (editor, range) => {
        editor
          .chain()
          .focus()
          .insertContentAt(range, { type: "mathInline", attrs: { latex: "" } })
          .run();
        editNewMath(editor, "mathInline");
      },
    },
    {
      id: "mermaid",
      icon: Workflow,
      label: t("pages:editor.slash.commands.mermaid"),
      group: "content",
      aliases: ["diagram", "flowchart", "chart", "graph"],
      search: "mermaid diagram flowchart sequence graph chart",
      run: (editor, range) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({
            type: "codeBlock",
            attrs: { language: "mermaid" },
            content: [{ type: "text", text: MERMAID_SAMPLE }],
          })
          .run();
        selectNewMermaidSample(editor, range.from);
      },
    },
    {
      id: "date-today",
      icon: CalendarDays,
      label: t("pages:editor.slash.commands.today"),
      group: "date",
      aliases: ["date", "now"],
      search: "today date day",
      run: date(0),
    },
    {
      id: "date-tomorrow",
      icon: CalendarPlus,
      label: t("pages:editor.slash.commands.tomorrow"),
      group: "date",
      aliases: ["date"],
      search: "tomorrow date next day",
      run: date(1),
    },
    {
      id: "date-yesterday",
      icon: CalendarMinus,
      label: t("pages:editor.slash.commands.yesterday"),
      group: "date",
      aliases: ["date"],
      search: "yesterday date previous day",
      run: date(-1),
    },
    {
      id: "date-pick",
      icon: CalendarSearch,
      label: t("pages:editor.slash.commands.pick-date"),
      group: "date",
      aliases: ["date", "calendar"],
      search: "pick choose date calendar day",
      run: (editor, range) =>
        insertDateChip(editor, range, dayFromToday(0), { pick: true }),
    },
    {
      id: "move-up",
      icon: ArrowUp,
      label: t("tasks:detail.editor.block.moveUp"),
      group: "actions",
      shortcut: "Alt Shift ↑",
      search: "move up block",
      run: blockAction("moveUp"),
    },
    {
      id: "move-down",
      icon: ArrowDown,
      label: t("tasks:detail.editor.block.moveDown"),
      group: "actions",
      shortcut: "Alt Shift ↓",
      search: "move down block",
      run: blockAction("moveDown"),
    },
    {
      id: "duplicate",
      icon: CopyPlus,
      label: t("tasks:detail.editor.block.duplicate"),
      group: "actions",
      aliases: ["copy block", "clone"],
      search: "duplicate copy clone block",
      run: blockAction("duplicate"),
    },
    {
      id: "delete-block",
      icon: Trash2,
      label: t("tasks:detail.editor.block.delete"),
      group: "actions",
      aliases: ["remove"],
      search: "delete remove block",
      run: blockAction("delete"),
    },
    {
      id: "copy-block-link",
      icon: Link,
      label: t("pages:editor.slash.commands.copy-block-link"),
      group: "actions",
      aliases: ["anchor", "share", "link to block"],
      search: "copy link block anchor share",
      run: (editor, range) => {
        editor.chain().focus().deleteRange(range).run();
        actions.onCopyBlockLink(editor, range.from);
      },
    },
  ];
}
