import type { Editor } from "@tiptap/core";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";
import type { SlashCommand } from "@/components/editor/use-slash-menu";
import { useCreateWhiteboard } from "@/hooks/mutations/whiteboard/use-whiteboard-mutations";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import NewWhiteboardDialog from "./new-whiteboard-dialog";
import { dropSlashQuery } from "./slash-cancel";
import WhiteboardEmbedPicker, {
  type WhiteboardEmbedChoice,
} from "./whiteboard-embed-picker";
import {
  insertWhiteboardEmbed,
  whiteboardSlashCommands,
} from "./whiteboard-slash-commands";

type Options = {
  editor: Editor | null;
  workspaceId: string;
  projectId: string;
  canEdit: () => boolean;
};

/**
 * The page editor's whiteboard commands and the picker they open. The
 * commands show only with the project's Whiteboards on and the right
 * permission (whiteboard:read to embed, :create for a new board); the API
 * checks both again when the board is read or made.
 */
export function useWhiteboardEmbeds({
  editor,
  workspaceId,
  projectId,
  canEdit,
}: Options): { commands: SlashCommand[]; element: React.ReactNode } {
  const { t } = useTranslation();
  const { canReadWhiteboards, canCreateWhiteboards } = useWorkspacePermission();
  const { isEnabled } = useProjectFeatures({ projectId, workspaceId });
  const create = useCreateWhiteboard();
  const createBoard = create.mutateAsync;
  const [picking, setPicking] = useState<EditorRange | null>(null);
  // "New whiteboard" asks for the board's name first; the slash text stays
  // until the board is made, or goes when the dialog is closed.
  const [naming, setNaming] = useState<{
    editor: Editor;
    range: EditorRange;
  } | null>(null);

  const available = isEnabled("whiteboards") && canReadWhiteboards();
  const canCreate = available && canCreateWhiteboards();

  const onCreate = useCallback(
    async (active: Editor, range: EditorRange, title: string) => {
      // The slash text goes at once; the block lands where it was.
      active.chain().focus().deleteRange(range).run();
      const at = { from: range.from, to: range.from };
      try {
        const board = await createBoard({ projectId, title });
        if (!canEdit() || active.isDestroyed) return;
        insertWhiteboardEmbed(active, at, {
          whiteboardId: board.id,
          title: board.title,
        });
      } catch {
        toast.error(t("pages:editor.whiteboardEmbed.createFailed"));
      }
    },
    [createBoard, projectId, canEdit, t],
  );

  const commands = useMemo(
    () =>
      whiteboardSlashCommands(t, {
        ...(available
          ? {
              onEmbed: (_active: Editor, range: EditorRange) =>
                setPicking(range),
            }
          : {}),
        ...(canCreate
          ? {
              onCreate: (active: Editor, range: EditorRange) =>
                setNaming({ editor: active, range }),
            }
          : {}),
      }),
    [t, available, canCreate],
  );

  const name = (title: string) => {
    const target = naming;
    setNaming(null);
    if (!target || target.editor.isDestroyed || !canEdit()) return;
    void onCreate(target.editor, target.range, title);
  };

  const cancelNaming = () => {
    const target = naming;
    setNaming(null);
    if (target) dropSlashQuery(target.editor, target.range, true);
  };

  const cancelPicking = () => {
    const range = picking;
    setPicking(null);
    if (range) dropSlashQuery(editor, range, true);
  };

  const pick = (choice: WhiteboardEmbedChoice) => {
    const range = picking;
    setPicking(null);
    if (!editor || !range || !canEdit()) return;
    insertWhiteboardEmbed(editor, range, choice);
  };

  const element = (
    <>
      <WhiteboardEmbedPicker
        open={picking !== null}
        projectId={projectId}
        onPick={pick}
        onClose={cancelPicking}
      />
      <NewWhiteboardDialog
        open={naming !== null}
        busy={create.isPending}
        onCreate={name}
        onClose={cancelNaming}
      />
    </>
  );

  return { commands, element };
}
