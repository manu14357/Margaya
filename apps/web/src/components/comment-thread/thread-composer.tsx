import { useState } from "react";
import { useTranslation } from "react-i18next";
import CommentEditor from "@/components/activity/comment-editor";
import { Button } from "@/components/ui/button";
import { useIsOnline } from "@/hooks/use-is-online";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { toast } from "@/lib/toast";

export const COMPOSER_CLASS =
  "[&_.margaya-comment-editor-content_.ProseMirror]:min-h-[3rem] [&_.margaya-comment-editor-content_.ProseMirror]:px-2.5 [&_.margaya-comment-editor-content_.ProseMirror]:pt-2 [&_.margaya-comment-editor-content_.ProseMirror]:pb-1.5";

type ThreadComposerProps = {
  initial?: string;
  placeholder: string;
  submitLabel: string;
  pending: boolean;
  autoFocus?: boolean;
  /** Resolves true when saved: the composer then clears. */
  onSubmit: (content: string) => Promise<boolean>;
  onCancel?: () => void;
};

/** A comment editor with mentions, Ctrl+Enter to send and Esc to cancel. */
export default function ThreadComposer({
  initial = "",
  placeholder,
  submitLabel,
  pending,
  autoFocus,
  onSubmit,
  onCancel,
}: ThreadComposerProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(initial);
  // Comments live on the server and are not queued: a queued one would be
  // lost with the tab.
  const online = useIsOnline();

  const submit = useSingleFlight(async () => {
    if (!online) return;
    const content = draft.trim();
    if (!content) {
      toast.error(t("common:commentThreads.toasts.empty"));
      return;
    }
    if (await onSubmit(content)) setDraft("");
  });

  return (
    <div className="rounded-lg border border-border/80 bg-card/70 focus-within:border-ring/60">
      <CommentEditor
        value={draft}
        onChange={setDraft}
        placeholder={placeholder}
        className={COMPOSER_CLASS}
        allowFileUploads={false}
        showQuickAttachButton={false}
        slashMenuPosition="fixed"
        autoFocus={autoFocus}
        onSubmitShortcut={() => void submit()}
        onCancelShortcut={onCancel}
      />
      <div className="flex items-center justify-end gap-1 border-border/70 border-t p-1.5">
        {!online && (
          <p
            className="me-auto px-1 text-muted-foreground text-xs"
            role="status"
          >
            {t("pages:comments.offline")}
          </p>
        )}
        {onCancel && (
          <Button variant="ghost" size="xs" onClick={onCancel}>
            {t("common:commentThreads.cancel")}
          </Button>
        )}
        <Button
          size="xs"
          loading={pending}
          disabled={!draft.trim() || !online}
          onClick={() => void submit()}
        >
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
