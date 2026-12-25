import type { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import {
  Brain,
  Languages,
  Lightbulb,
  ListTodo,
  ListTree,
  type LucideIcon,
  Maximize2,
  MessageSquareHeart,
  Minimize2,
  PenLine,
  Sparkles,
  SpellCheck,
  Table2,
  TextQuote,
  WandSparkles,
} from "lucide-react";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";
import type { SlashCommand } from "@/components/editor/use-slash-menu";
import type { AiUiLocale, EditorAiAction } from "@/fetchers/ai/writing";
import { GUEST_LOCALES } from "@/hooks/use-guest-locale";
import { type EditorAiRange, rangeMarkdown } from "./editor-ai-apply";
import { editorAiActionKey, editorAiToneKey } from "./editor-ai-menu";
import {
  CHANGE_TONES,
  type EditorAiRequest,
  type EditorAiSource,
  MAX_AI_PASSAGE_CHARS,
} from "./use-editor-ai";

// The page slash menu's AI group. Without a selection, each action reads
// one of three sources around the "/" it was typed at:
// - "cursor": the page up to the cursor (continue writing);
// - "page": the whole page (summaries, outlines, to-dos, tables, ideas,
//   and the context of a free prompt);
// - "block": the block the "/" is in, else the block above (rewrites,
//   tone, translation, explanations), which the suggestion can replace.
// Page and cursor suggestions go in at the cursor.

export type SlashAiSourceKind = "cursor" | "page" | "block";

/** The tail of a long text, cut at a paragraph break when one is near. */
function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(text.length - max);
  const paragraph = cut.indexOf("\n\n");
  return paragraph >= 0 && paragraph < max / 4 ? cut.slice(paragraph + 2) : cut;
}

function blockRangeAround(editor: Editor, pos: number): EditorAiRange | null {
  const { doc } = editor.state;
  const $pos = doc.resolve(Math.min(pos, doc.content.size));
  if ($pos.depth < 1) return null;
  const index = $pos.index(0);
  const start = $pos.before(1);
  const current = doc.child(index);
  if (current.textContent.trim()) {
    return { from: start, to: start + current.nodeSize };
  }
  if (index === 0) return null;
  const previous = doc.child(index - 1);
  if (!previous.textContent.trim()) return null;
  return { from: start - previous.nodeSize, to: start };
}

/**
 * What a slash AI action reads, taken at the cursor after the "/query"
 * is removed. Null when the source holds no text.
 */
export function slashAiSource(
  editor: Editor,
  kind: SlashAiSourceKind,
): EditorAiSource | null {
  const cursor = editor.state.selection.from;
  const point = { from: cursor, to: cursor };
  if (kind === "block") {
    const range = blockRangeAround(editor, cursor);
    if (!range) return null;
    // Never shortened: the answer may replace the whole block.
    const text = rangeMarkdown(editor, range);
    return text.trim() ? { range, text } : null;
  }
  const before = rangeMarkdown(editor, { from: 0, to: cursor });
  if (kind === "cursor") {
    const text = tail(before, MAX_AI_PASSAGE_CHARS);
    return text.trim() ? { range: point, text } : null;
  }
  const whole = rangeMarkdown(editor, {
    from: 0,
    to: editor.state.doc.content.size,
  });
  // A long page sends the part that leads up to the cursor.
  const text =
    whole.length <= MAX_AI_PASSAGE_CHARS
      ? whole
      : tail(before, MAX_AI_PASSAGE_CHARS);
  return text.trim() ? { range: point, text } : null;
}

/** Starts an AI action from the page editor (see `useEditorAi().start`). */
export type StartPageAi = (
  request: EditorAiRequest,
  source: EditorAiSource,
) => void;

/**
 * Runs a slash AI action: removes the "/query", reads the action's source
 * and starts it. With nothing to read (an empty page or line), it opens the
 * free prompt at the cursor instead, so the person can say what to write.
 */
export function runSlashAi(
  editor: Editor,
  range: EditorRange,
  request: EditorAiRequest,
  kind: SlashAiSourceKind,
  start: StartPageAi,
) {
  editor.chain().focus().deleteRange(range).run();
  const source = slashAiSource(editor, kind);
  if (source) {
    start(request, source);
    return;
  }
  const cursor = editor.state.selection.from;
  start({ action: "write" }, { range: { from: cursor, to: cursor }, text: "" });
}

type Item = {
  action: EditorAiAction;
  kind: SlashAiSourceKind;
  icon: LucideIcon;
  aliases: readonly string[];
  /** A label other than the action's own name. */
  labelKey?: string;
};

const ITEMS: readonly Item[] = [
  {
    action: "write",
    kind: "page",
    icon: Sparkles,
    aliases: ["ai", "ask", "prompt", "write", "generate", "assistant"],
  },
  {
    action: "continue",
    kind: "cursor",
    icon: PenLine,
    aliases: ["ai", "continue", "write", "more", "next", "autocomplete"],
  },
  {
    action: "summarize",
    kind: "page",
    icon: TextQuote,
    aliases: ["ai", "summary", "summarize", "tldr", "recap"],
    labelKey: "ai:writing.summary.page",
  },
  {
    action: "outline",
    kind: "page",
    icon: ListTree,
    aliases: ["ai", "outline", "headings", "structure"],
  },
  {
    action: "todo",
    kind: "page",
    icon: ListTodo,
    aliases: ["ai", "todo", "to-do", "tasks", "checklist", "action items"],
  },
  {
    action: "table",
    kind: "page",
    icon: Table2,
    aliases: ["ai", "table", "grid", "columns"],
  },
  {
    action: "brainstorm",
    kind: "page",
    icon: Brain,
    aliases: ["ai", "brainstorm", "ideas", "ideate"],
  },
  {
    action: "improve",
    kind: "block",
    icon: WandSparkles,
    aliases: ["ai", "improve", "rewrite", "polish"],
  },
  {
    action: "fix",
    kind: "block",
    icon: SpellCheck,
    aliases: ["ai", "fix", "spelling", "grammar", "typo", "proofread"],
  },
  {
    action: "shorter",
    kind: "block",
    icon: Minimize2,
    aliases: ["ai", "shorter", "shorten", "concise", "condense"],
  },
  {
    action: "longer",
    kind: "block",
    icon: Maximize2,
    aliases: ["ai", "longer", "expand", "lengthen", "elaborate"],
  },
  {
    action: "explain",
    kind: "block",
    icon: Lightbulb,
    aliases: ["ai", "explain", "clarify", "meaning"],
  },
];

/**
 * The `ai` slash group: Ask AI, continue writing, page-wide generation,
 * block rewrites, and "Change tone" and "Translate to…" as submenus.
 */
export function pageAiSlashCommands(
  t: TFunction,
  start: StartPageAi,
): SlashCommand[] {
  const command = (
    id: string,
    label: string,
    icon: LucideIcon,
    aliases: readonly string[],
    request: EditorAiRequest,
    kind: SlashAiSourceKind,
  ): SlashCommand => ({
    id,
    label,
    group: "ai",
    icon,
    aliases,
    search: "ai",
    run: (editor, range) => runSlashAi(editor, range, request, kind, start),
  });

  const items = ITEMS.map((item) =>
    command(
      `ai-${item.action}`,
      t(item.labelKey ?? editorAiActionKey(item.action)),
      item.icon,
      item.aliases,
      { action: item.action },
      item.kind,
    ),
  );

  const tone: SlashCommand = {
    ...command(
      "ai-tone",
      t("ai:writing.actions.tone"),
      MessageSquareHeart,
      ["ai", "tone", "voice", "style"],
      { action: "tone" },
      "block",
    ),
    children: CHANGE_TONES.map((value) =>
      command(
        `ai-tone-${value}`,
        t("ai:writing.tone.label", { tone: t(editorAiToneKey(value)) }),
        MessageSquareHeart,
        ["ai", "tone", value],
        { action: "tone", tone: value },
        "block",
      ),
    ),
  };

  const translate: SlashCommand = {
    ...command(
      "ai-translate",
      t("ai:writing.actions.translate"),
      Languages,
      ["ai", "translate", "language"],
      { action: "translate" },
      "block",
    ),
    children: GUEST_LOCALES.map((locale) =>
      command(
        `ai-translate-${locale.code}`,
        t("ai:writing.slash.translateTo", { language: locale.nativeName }),
        Languages,
        ["translate", locale.code.toLowerCase(), locale.code.slice(0, 2)],
        { action: "translate", language: locale.code as AiUiLocale },
        "block",
      ),
    ),
  };

  return [...items, tone, translate];
}
