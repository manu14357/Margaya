import type { Editor, EditorEvents } from "@tiptap/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { normalizeUrl } from "@/lib/editor-url-utils";
import { toast } from "@/lib/toast";
import {
  bookmarkFromPreview,
  type LinkPreviewResult,
} from "./extensions/bookmark-card";

type ComposerState = { top: number; left: number; pos: number };

type Options = {
  editor: Editor | null;
  canEdit: () => boolean;
  fetchPreview: (url: string) => Promise<LinkPreviewResult>;
};

/**
 * "Bookmark": asks for a link, reads its preview through the API, then
 * inserts the card where the slash was. A link whose preview can't be read
 * still becomes a card, showing its address.
 */
export function useBookmarkComposer({
  editor,
  canEdit,
  fetchPreview,
}: Options) {
  const { t } = useTranslation();
  const [composer, setComposer] = useState<ComposerState | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const composerRef = useRef(composer);
  composerRef.current = composer;

  const close = useCallback(() => {
    setComposer(null);
    setUrl("");
    setError("");
    setLoading(false);
  }, []);

  const open = useCallback(
    (position: { top: number; left: number }) => {
      if (!editor) return;
      setComposer({ ...position, pos: editor.state.selection.from });
      setUrl("");
      setError("");
    },
    [editor],
  );

  // Keeps the insert position on its spot while others edit the page.
  useEffect(() => {
    if (!editor || !composer) return;
    const onTransaction = ({ transaction }: EditorEvents["transaction"]) => {
      if (!transaction.docChanged) return;
      setComposer((current) =>
        current
          ? { ...current, pos: transaction.mapping.map(current.pos) }
          : current,
      );
    };
    editor.on("transaction", onTransaction);
    return () => {
      editor.off("transaction", onTransaction);
    };
  }, [editor, composer]);

  const submit = async () => {
    const current = composerRef.current;
    if (!editor || !current || loading || !canEdit()) return;
    const normalized = normalizeUrl(url);
    if (!normalized) {
      setError(t("tasks:detail.editor.embed.errors.invalidUrl"));
      return;
    }
    setLoading(true);
    const preview = await fetchPreview(normalized).catch(() => null);
    const latest = composerRef.current;
    if (!latest || editor.isDestroyed || !canEdit()) {
      close();
      return;
    }
    const position = Math.min(latest.pos, editor.state.doc.content.size);
    editor
      .chain()
      .focus()
      .insertContentAt(position, {
        type: "bookmarkCard",
        attrs: bookmarkFromPreview(normalized, preview),
      })
      .run();
    close();
    // The card still shows the address; say why, and how to try again.
    if (!preview) toast.info(t("pages:editor.bookmark.previewFailed"));
  };

  const element =
    editor && composer ? (
      <div
        className="margaya-embed-composer"
        style={{ top: composer.top, left: composer.left, position: "absolute" }}
      >
        <form
          className="margaya-embed-composer-form"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              close();
              editor.commands.focus();
            }
          }}
        >
          <Input
            size="sm"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setError("");
            }}
            placeholder={t("pages:editor.bookmark.inputPlaceholder")}
            aria-label={t("pages:editor.bookmark.inputPlaceholder")}
            disabled={loading}
            autoFocus
          />
          <div className="margaya-embed-composer-actions">
            <Button type="submit" size="xs" disabled={loading}>
              {loading && <Spinner className="size-3" />}
              {t("pages:editor.bookmark.create")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => {
                close();
                editor.commands.focus();
              }}
            >
              {t("common:actions.cancel")}
            </Button>
          </div>
          {error && (
            <p className="margaya-embed-composer-error" role="alert">
              {error}
            </p>
          )}
        </form>
      </div>
    ) : null;

  return { open, close, element, isOpen: composer !== null };
}
