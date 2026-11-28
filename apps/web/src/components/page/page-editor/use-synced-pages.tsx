import type { Editor } from "@tiptap/core";
import type { TFunction } from "i18next";
import { Repeat2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { EditorRange } from "@/components/editor/use-editor-asset-upload";
import type { SlashCommand } from "@/components/editor/use-slash-menu";
import { dropSlashQuery } from "./slash-cancel";
import SyncedPagePicker from "./synced-page-picker";

/** The "Synced page" command in the slash menu's Page group. */
export function syncedPageSlashCommand(
  t: TFunction,
  onPick: (editor: Editor, range: EditorRange) => void,
): SlashCommand {
  return {
    id: "synced-page",
    icon: Repeat2,
    label: t("pages:editor.slash.commands.synced-page"),
    group: "page",
    aliases: ["synced", "sync", "mirror", "transclude"],
    search: "synced block page sync mirror embed live content",
    run: (editor, range) => onPick(editor, range),
  };
}

/** Puts a synced block of the page where the slash was. */
export function insertSyncedPage(
  editor: Editor,
  range: EditorRange,
  pageId: string,
): boolean {
  return editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent({ type: "syncedPage", attrs: { pageId } })
    .run();
}

type Options = {
  editor: Editor | null;
  projectId: string;
  pageId: string;
  canEdit: () => boolean;
};

/**
 * The page editor's synced-page command and the picker it opens. The
 * picker lists the project's pages other than this one; the block checks
 * access again for every reader, and the API for every socket.
 */
export function useSyncedPages({
  editor,
  projectId,
  pageId,
  canEdit,
}: Options): { commands: SlashCommand[]; element: React.ReactNode } {
  const { t } = useTranslation();
  const [picking, setPicking] = useState<EditorRange | null>(null);

  const open = useCallback(
    (_active: Editor, range: EditorRange) => setPicking(range),
    [],
  );
  const commands = useMemo(
    () => (pageId ? [syncedPageSlashCommand(t, open)] : []),
    [t, open, pageId],
  );

  const pick = (sourceId: string) => {
    const range = picking;
    setPicking(null);
    if (!editor || !range || !canEdit() || sourceId === pageId) return;
    insertSyncedPage(editor, range, sourceId);
  };

  const element = (
    <SyncedPagePicker
      open={picking !== null}
      projectId={projectId}
      currentPageId={pageId}
      onPick={pick}
      onClose={() => {
        const range = picking;
        setPicking(null);
        if (range) dropSlashQuery(editor, range, true);
      }}
    />
  );

  return { commands, element };
}
