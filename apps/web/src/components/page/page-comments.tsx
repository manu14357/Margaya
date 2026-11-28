import type { Editor } from "@tiptap/core";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import CommentThreadPanel from "@/components/comment-thread/comment-thread-panel";
import { useCommentThreads } from "@/hooks/queries/comment-thread/use-comment-threads";
import {
  revealThreadAnchor,
  useCommentHighlights,
} from "@/lib/comment-threads/comment-highlights";
import {
  useActiveThreadId,
  useCommentUi,
} from "@/lib/comment-threads/comment-ui-store";
import { resolveThreadAnchor } from "@/lib/comment-threads/page-anchors";
import type { CommentThread } from "@/types/comment-thread";
import type { Page, PagePanel } from "@/types/page";
import "@/components/comment-thread/comment-thread.css";

/**
 * The page's comment highlights and its link to the side panel, for the
 * page screen: open threads are highlighted in the text, a click on one
 * focuses it in the Comments panel, and starting a thread opens the panel.
 */
export function usePageCommentThreads({
  pageId,
  enabled,
  editor,
  openPanel,
}: {
  pageId: string;
  enabled: boolean;
  editor: Editor | null;
  openPanel: (panel: PagePanel) => void;
}) {
  const page = { id: pageId };
  const target = { type: "page" as const, id: pageId };
  const query = useCommentThreads(target, enabled);
  const activeId = useActiveThreadId(page.id);
  const activate = useCommentUi((state) => state.activate);
  useCommentHighlights(editor, query.data?.threads, activeId, (threadId) =>
    activate(page.id, threadId, { openPanel: true }),
  );

  const request = useCommentUi((state) =>
    state.panelRequest?.targetId === page.id ? state.panelRequest.at : null,
  );
  const openPanelRef = useRef(openPanel);
  openPanelRef.current = openPanel;
  useEffect(() => {
    if (request !== null) openPanelRef.current("comments");
  }, [request]);
}

/** The Comments tab of the side panel: the page's threads. */
export default function PageComments({
  page,
  editor = null,
}: {
  page: Page;
  editor?: Editor | null;
}) {
  const { t } = useTranslation();

  const anchorLabel = (thread: CommentThread) => {
    if (thread.anchorKind === "page") return null;
    if (editor && !resolveThreadAnchor(editor.state, thread)) {
      return t("common:commentThreads.anchors.detached");
    }
    return thread.anchorKind === "block"
      ? t("common:commentThreads.anchors.block")
      : null;
  };

  return (
    <CommentThreadPanel
      target={{ type: "page", id: page.id }}
      anchorLabel={anchorLabel}
      wholePlaceholder={t("common:commentThreads.pagePlaceholder")}
      onFocusThread={(thread) => {
        if (editor) revealThreadAnchor(editor, thread.id);
      }}
      closedNote={
        page.archivedAt ? (
          <p className="text-muted-foreground text-xs">
            {t("pages:comments.archivedNote")}
          </p>
        ) : null
      }
    />
  );
}
