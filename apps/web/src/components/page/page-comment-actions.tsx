import type { Editor } from "@tiptap/core";
import { BubbleMenu } from "@tiptap/react/menus";
import { MessageSquarePlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useCommentThreads } from "@/hooks/queries/comment-thread/use-comment-threads";
import { useCommentUi } from "@/lib/comment-threads/comment-ui-store";
import {
  blockAnchor,
  selectionAnchor,
} from "@/lib/comment-threads/page-anchors";

/**
 * Starting a comment thread from the page editor: on the selected text or
 * on a block. Only for the live editor (`enabled`), whose anchors follow the
 * shared document; the panel's composer covers the rest.
 */
export function usePageCommentActions(pageId: string, enabled: boolean) {
  const target = { type: "page" as const, id: pageId };
  const query = useCommentThreads(target, enabled);
  const startDraft = useCommentUi((state) => state.startDraft);
  const canComment = enabled && Boolean(query.data?.canComment);
  return {
    canComment,
    onSelection(editor: Editor) {
      const anchor = selectionAnchor(editor);
      if (!anchor) return;
      startDraft({ target, anchor });
      // The anchor holds the range now. Collapse the selection so the
      // formatting bubble doesn't linger over the page (at a stale spot once
      // the side panel opens) while the person writes in the composer.
      editor.commands.setTextSelection(editor.state.selection.to);
    },
    onBlock(editor: Editor, pos: number) {
      const anchor = blockAnchor(editor, pos);
      if (anchor) startDraft({ target, anchor });
    },
  };
}

/**
 * A "Comment" button over a text selection in a read-only page (a locked
 * page, or a person who may comment but not edit). Editable pages show it
 * in the formatting bubble instead.
 */
export function CommentSelectionBubble({
  editor,
  onComment,
}: {
  editor: Editor;
  onComment: () => void;
}) {
  const { t } = useTranslation();
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="margaya-comment-bubble"
      className="margaya-tiptap-bubble is-page"
      shouldShow={({ from, to }) => from !== to}
    >
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="margaya-tiptap-bubble-btn is-labelled gap-1.5"
        onClick={onComment}
      >
        <MessageSquarePlus className="size-4" />
        {t("common:commentThreads.commentOnSelection")}
      </Button>
    </BubbleMenu>
  );
}
