import type { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import { PenTool, SquarePen } from "lucide-react";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";
import type { SlashCommand } from "@/components/editor/use-slash-menu";

export type WhiteboardSlashActions = {
  /** Opens the board picker; the chosen board replaces the slash range. */
  onEmbed?: (editor: Editor, range: EditorRange) => void;
  /** Creates a board in the page's project and embeds it there. */
  onCreate?: (editor: Editor, range: EditorRange) => void;
};

/**
 * The "Whiteboard elements" group: embed a board (or one of its frames) as a
 * live preview, or start a new board right in the page. An action left out
 * (no whiteboard:read or :create, or the project's Whiteboards off) hides
 * its command.
 */
export function whiteboardSlashCommands(
  t: TFunction,
  { onEmbed, onCreate }: WhiteboardSlashActions,
): SlashCommand[] {
  const commands: SlashCommand[] = [];
  if (onEmbed) {
    commands.push({
      id: "whiteboard-embed",
      icon: PenTool,
      label: t("pages:editor.slash.commands.whiteboard-embed"),
      group: "whiteboard",
      aliases: ["whiteboard", "board", "canvas", "frame"],
      search: "whiteboard board canvas embed frame drawing diagram",
      run: (editor, range) => onEmbed(editor, range),
    });
  }
  if (onCreate) {
    commands.push({
      id: "whiteboard-new",
      icon: SquarePen,
      label: t("pages:editor.slash.commands.whiteboard-new"),
      group: "whiteboard",
      aliases: ["new whiteboard", "new board", "canvas"],
      search: "whiteboard board canvas new create drawing",
      run: (editor, range) => onCreate(editor, range),
    });
  }
  return commands;
}

/** Puts an embed of the board (or one frame) where the slash was. */
export function insertWhiteboardEmbed(
  editor: Editor,
  range: EditorRange,
  embed: { whiteboardId: string; frameId?: string; title: string },
): boolean {
  return editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent({
      type: "whiteboardEmbed",
      attrs: {
        whiteboardId: embed.whiteboardId,
        frameId: embed.frameId ?? "",
        title: embed.title,
      },
    })
    .run();
}
