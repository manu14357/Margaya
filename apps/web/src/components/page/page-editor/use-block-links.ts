import { useLocation } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { generateLink } from "@/lib/generate-link";
import {
  blockHash,
  blockIdFromHash,
  ensureBlockAnchor,
  revealBlockAnchor,
} from "@/lib/pages/block-anchors";
import { pagePath } from "@/lib/pages/page-paths";
import { toast } from "@/lib/toast";

// The live document arrives after the editor mounts, so a link's block is
// looked for on every change for a while, then given up on (the page then
// simply stays at the top).
const REVEAL_WAIT_MS = 15_000;

type Options = {
  editor: Editor | null;
  workspaceId: string;
  projectId: string;
  pageId: string;
};

/**
 * Block links: "Copy link to block" for the block at a position, and, when
 * the page opens with `#block-…`, scrolling to that block and flashing it.
 */
export function useBlockLinks({
  editor,
  workspaceId,
  projectId,
  pageId,
}: Options) {
  const { t } = useTranslation();
  const hash = useLocation({ select: (location) => location.hash });

  useEffect(() => {
    if (!editor) return;
    const id = blockIdFromHash(hash || window.location.hash);
    if (!id) return;
    let frame = 0;
    const attempt = () => {
      frame = 0;
      if (revealBlockAnchor(editor, id)) stop();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(attempt);
    };
    const timer = window.setTimeout(() => stop(), REVEAL_WAIT_MS);
    function stop() {
      window.clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      editor?.off("transaction", schedule);
    }
    editor.on("transaction", schedule);
    schedule();
    return stop;
  }, [editor, hash]);

  const copyBlockLink = useCallback(
    async (pos: number) => {
      if (!editor) return false;
      const id = ensureBlockAnchor(editor, pos);
      const url = generateLink(
        `${pagePath(workspaceId, projectId, pageId)}${id ? blockHash(id) : ""}`,
      );
      if (await copyToClipboard(url)) {
        toast.success(t("pages:editor.blockLink.copied"));
        return true;
      }
      toast.error(t("tasks:taskKey.clipboardError"));
      return false;
    },
    [editor, pageId, projectId, t, workspaceId],
  );

  return { copyBlockLink };
}
