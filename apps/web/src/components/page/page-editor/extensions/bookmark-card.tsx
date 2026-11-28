import {
  type BookmarkAttributes,
  BookmarkCard as BookmarkCardNode,
  bookmarkAttributes,
} from "@margaya/editor-schema";
import type { NodeViewProps } from "@tiptap/react";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
} from "@tiptap/react";
import { ExternalLink, Globe, Link2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";
import "./page-content-blocks.css";

export type LinkPreviewResult = {
  title: string | null;
  description: string | null;
  siteName: string | null;
  iconUrl: string | null;
  imageUrl: string | null;
};

export type BookmarkCardOptions = {
  /** Reads a link's preview through the API; absent in read-only copies. */
  fetchPreview: ((url: string) => Promise<LinkPreviewResult>) | null;
};

/** Card attributes for `url` from a preview (or the URL alone). */
export function bookmarkFromPreview(
  url: string,
  preview: LinkPreviewResult | null,
): BookmarkAttributes {
  return bookmarkAttributes({
    url,
    title: preview?.title ?? "",
    description: preview?.description ?? "",
    siteName: preview?.siteName ?? "",
    iconUrl: preview?.iconUrl ?? "",
    imageUrl: preview?.imageUrl ?? "",
  });
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A remote image that hides itself when it doesn't load. */
function RemoteImage({ src, className }: { src: string; className: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return (
    <img
      src={src}
      alt=""
      className={className}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

function BookmarkCardView({
  node,
  editor,
  extension,
  selected,
  getPos,
  updateAttributes,
}: NodeViewProps) {
  const { t } = useTranslation();
  const card = bookmarkAttributes(node.attrs);
  const { fetchPreview } = extension.options as BookmarkCardOptions;
  const editable = useEditorState({
    editor,
    selector: ({ editor: current }) => current.isEditable,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const host = hostname(card.url);

  if (!card.url) return <NodeViewWrapper />;

  const refresh = async () => {
    if (!fetchPreview || refreshing) return;
    setRefreshing(true);
    setFailed(false);
    try {
      const preview = await fetchPreview(card.url);
      updateAttributes(bookmarkFromPreview(card.url, preview));
    } catch {
      setFailed(true);
    } finally {
      setRefreshing(false);
    }
  };

  // Back to a plain link in its own paragraph (the reverse of "Bookmark").
  const turnIntoLink = () => {
    const pos = getPos();
    if (pos === undefined) return;
    const text = card.title || card.url;
    editor
      .chain()
      .focus()
      .insertContentAt(
        { from: pos, to: pos + node.nodeSize },
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text,
              marks: [{ type: "link", attrs: { href: card.url } }],
            },
          ],
        },
      )
      .run();
  };

  const body = (
    <>
      <span className="margaya-bookmark-text">
        <span className="margaya-bookmark-title">{card.title || host}</span>
        {card.description && (
          <span className="margaya-bookmark-description">
            {card.description}
          </span>
        )}
        <span className="margaya-bookmark-site">
          {card.iconUrl ? (
            <RemoteImage src={card.iconUrl} className="margaya-bookmark-icon" />
          ) : (
            <Globe className="size-3.5" aria-hidden="true" />
          )}
          <span className="truncate">{card.siteName || host}</span>
        </span>
      </span>
      <RemoteImage src={card.imageUrl} className="margaya-bookmark-image" />
    </>
  );

  return (
    <NodeViewWrapper
      className={cn("margaya-bookmark", selected && "is-selected")}
      data-type="margaya-bookmark"
    >
      {editable ? (
        // While editing, a click selects the card; "Open link" opens it.
        <div className="margaya-bookmark-card" contentEditable={false}>
          {body}
        </div>
      ) : (
        <a
          className="margaya-bookmark-card"
          href={card.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
        >
          {body}
        </a>
      )}
      {editable && (
        <span className="margaya-bookmark-actions" contentEditable={false}>
          <a
            className="margaya-bookmark-action"
            href={card.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            aria-label={t("pages:editor.bookmark.open")}
            title={t("pages:editor.bookmark.open")}
          >
            <ExternalLink className="size-3.5" />
          </a>
          {fetchPreview && (
            <button
              type="button"
              className="margaya-bookmark-action"
              onClick={() => void refresh()}
              disabled={refreshing}
              aria-label={t("pages:editor.bookmark.refresh")}
              title={t("pages:editor.bookmark.refresh")}
            >
              <RefreshCw
                className={cn("size-3.5", refreshing && "animate-spin")}
              />
            </button>
          )}
          <button
            type="button"
            className="margaya-bookmark-action"
            onClick={turnIntoLink}
            aria-label={t("pages:editor.bookmark.toLink")}
            title={t("pages:editor.bookmark.toLink")}
          >
            <Link2 className="size-3.5" />
          </button>
        </span>
      )}
      {failed && (
        <span className="margaya-bookmark-failed" role="status">
          {t("pages:editor.bookmark.unavailable")}
        </span>
      )}
    </NodeViewWrapper>
  );
}

export const BookmarkCard = BookmarkCardNode.extend<BookmarkCardOptions>({
  addOptions() {
    return { fetchPreview: null };
  },

  addNodeView() {
    return ReactNodeViewRenderer(BookmarkCardView, {
      stopEvent: ({ event }) =>
        event.target instanceof Element &&
        event.target.closest(".margaya-bookmark-actions") !== null,
    });
  },
});
