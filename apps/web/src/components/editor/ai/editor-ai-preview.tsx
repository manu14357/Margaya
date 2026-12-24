import type { Editor } from "@tiptap/core";
import {
  ArrowDownToLine,
  Eye,
  Pencil,
  Plus,
  Replace,
  RotateCw,
  Sparkles,
  X,
} from "lucide-react";
import type { KeyboardEvent, RefObject } from "react";
import { useEffect, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiIncompleteNote } from "@/components/ai/ai-incomplete-note";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { AiUiLocale } from "@/fetchers/ai/writing";
import { GUEST_LOCALES } from "@/hooks/use-guest-locale";
import AiFeedbackButtons from "./ai-feedback-buttons";
import { editorAiActionKey, editorAiToneKey } from "./editor-ai-menu";
import { EditorAiRendered } from "./editor-ai-rendered";
import { EditorAiToneSwitch } from "./editor-ai-tone-switch";
import {
  CHANGE_TONES,
  type EditorAi,
  GENERATIVE_AI_ACTIONS,
  TONED_ACTIONS,
} from "./use-editor-ai";
import { useKeepInView } from "./use-keep-in-view";

type EditorAiPreviewProps = {
  editor: Editor;
  ai: EditorAi;
  /** The positioned editor shell the preview is placed in. */
  shellRef: RefObject<HTMLElement | null>;
};

/**
 * The suggestion under the passage (or at the cursor): it streams in as it
 * will look in the document, can be edited as Markdown, and only reaches
 * the document through Replace or Insert. Escape discards.
 */
export default function EditorAiPreview({
  editor,
  ai,
  shellRef,
}: EditorAiPreviewProps) {
  const { t } = useTranslation();
  const { session, status, suggestion } = ai;
  const [top, setTop] = useState<number | null>(null);
  const [instruction, setInstruction] = useState("");
  const [editing, setEditing] = useState(false);
  const rangeEnd = session?.range.to ?? null;
  const viewRef = useKeepInView<HTMLElement>(session !== null, status);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (rangeEnd === null || !shell || editor.isDestroyed) return;
    const place = () => {
      try {
        const end = Math.min(rangeEnd, editor.state.doc.content.size);
        const coords = editor.view.coordsAtPos(end);
        setTop(coords.bottom - shell.getBoundingClientRect().top + 8);
      } catch {
        setTop(null);
      }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [editor, rangeEnd, shellRef]);

  useEffect(() => {
    if (session && !session.request) setInstruction("");
  }, [session]);

  // A new answer starts in the rendered view.
  useEffect(() => {
    if (status === "streaming") setEditing(false);
  }, [status]);

  if (!session) return null;

  const { request, pending } = session;
  const asking = request === null;
  const title = request
    ? request.action === "custom" || request.action === "write"
      ? request.instruction
      : request.action === "tone" && request.tone
        ? `${t(editorAiActionKey("tone"))}: ${t(editorAiToneKey(request.tone))}`
        : t(editorAiActionKey(request.action))
    : t(editorAiActionKey(pending ?? "custom"));
  const generative = request
    ? GENERATIVE_AI_ACTIONS.has(request.action)
    : false;
  const hasText = Boolean(suggestion.trim());

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      ai.discard();
    }
  };

  const replaceButton = (primary: boolean) => (
    <Button
      key="replace"
      type="button"
      size="xs"
      variant={primary ? "default" : "outline"}
      disabled={!hasText || !session.rangeIntact}
      onClick={() => ai.apply("replace", suggestion)}
    >
      <Replace />
      {t("ai:writing.preview.replace")}
    </Button>
  );
  const belowButton = (primary: boolean) => (
    <Button
      key="below"
      type="button"
      size="xs"
      variant={primary ? "default" : "outline"}
      disabled={!hasText}
      onClick={() => ai.apply("below", suggestion)}
    >
      <ArrowDownToLine />
      {t("ai:writing.preview.insertBelow")}
    </Button>
  );
  // At the cursor there is nothing to replace: one Insert. Over a passage,
  // edits replace it first and new writing goes below it first.
  const applyButtons = session.collapsed ? (
    <Button
      type="button"
      size="xs"
      disabled={!hasText}
      onClick={() => ai.apply("replace", suggestion)}
    >
      <Plus />
      {t("ai:writing.preview.insert")}
    </Button>
  ) : generative ? (
    [belowButton(true), replaceButton(false)]
  ) : (
    [replaceButton(true), belowButton(false)]
  );

  return (
    <section
      ref={viewRef}
      aria-label={t("ai:writing.preview.label")}
      className="absolute scroll-my-4 inset-x-0 z-30 mx-auto max-w-2xl rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg/5"
      style={{ top: top ?? "100%" }}
      onKeyDown={onKeyDown}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="mb-2 flex items-center gap-2">
        <Sparkles
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 flex-1 truncate font-medium text-sm">
          {title}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t("ai:writing.preview.discard")}
          title={t("ai:writing.preview.discard")}
          onClick={ai.discard}
        >
          <X />
        </Button>
      </div>

      {asking && pending === "translate" ? (
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="mb-1.5 text-muted-foreground text-xs">
            {t("ai:writing.preview.pickLanguage")}
          </legend>
          {GUEST_LOCALES.map((locale, index) => (
            <Button
              key={locale.code}
              type="button"
              size="xs"
              variant="outline"
              lang={locale.code}
              autoFocus={index === 0}
              onClick={() =>
                ai.complete({ language: locale.code as AiUiLocale })
              }
            >
              {locale.nativeName}
            </Button>
          ))}
        </fieldset>
      ) : asking && pending === "tone" ? (
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="mb-1.5 text-muted-foreground text-xs">
            {t("ai:writing.preview.pickTone")}
          </legend>
          {CHANGE_TONES.map((tone, index) => (
            <Button
              key={tone}
              type="button"
              size="xs"
              variant="outline"
              autoFocus={index === 0}
              onClick={() => ai.complete({ tone })}
            >
              {t(editorAiToneKey(tone))}
            </Button>
          ))}
        </fieldset>
      ) : asking ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            ai.ask(instruction);
          }}
        >
          <Input
            size="sm"
            autoFocus
            value={instruction}
            maxLength={500}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder={t(
              pending === "write"
                ? "ai:writing.writePlaceholder"
                : "ai:writing.customPlaceholder",
            )}
            aria-label={t(editorAiActionKey(pending ?? "custom"))}
          />
          <Button type="submit" size="xs" disabled={!instruction.trim()}>
            {t("ai:writing.customSubmit")}
          </Button>
        </form>
      ) : status === "error" ? (
        <div className="flex flex-wrap items-center gap-2">
          <p
            role="alert"
            className="flex-1 text-destructive-foreground text-sm"
          >
            {t(ai.errorKey ?? "ai:errors.unknown")}
          </p>
          <Button type="button" size="xs" variant="outline" onClick={ai.retry}>
            {t("ai:writing.preview.retry")}
          </Button>
        </div>
      ) : (
        <>
          {editing && status !== "streaming" ? (
            <Textarea
              size="sm"
              autoFocus
              aria-label={t("ai:writing.preview.editLabel")}
              className="max-h-64"
              value={suggestion}
              onChange={(event) => ai.setSuggestion(event.target.value)}
            />
          ) : (
            <div
              role="document"
              aria-label={t("ai:writing.preview.renderedLabel")}
              aria-live="polite"
              aria-busy={status === "streaming"}
              className="max-h-72 min-h-10 overflow-y-auto rounded-md bg-muted/40 px-2.5 py-2"
            >
              {hasText ? (
                <EditorAiRendered editor={editor} markdown={suggestion} />
              ) : status === "streaming" ? (
                <span className="inline-flex items-center gap-2 text-muted-foreground text-sm">
                  <Spinner className="size-3.5" />
                  {t("ai:writing.preview.generating")}
                </span>
              ) : null}
            </div>
          )}
          <AiIncompleteNote show={ai.cutOff} />
          {status === "done" && !hasText && (
            <p className="mt-2 text-muted-foreground text-xs">
              {t("ai:writing.preview.empty")}
            </p>
          )}
          {request &&
            TONED_ACTIONS.has(request.action) &&
            status !== "streaming" && (
              <EditorAiToneSwitch
                className="mt-2"
                tones={request.action === "tone" ? CHANGE_TONES : undefined}
                value={request.tone ?? ai.tone}
                onChange={ai.changeTone}
              />
            )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {status === "streaming" ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={ai.stop}
              >
                {t("ai:writing.preview.stop")}
              </Button>
            ) : (
              <>
                {applyButtons}
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={ai.retry}
                >
                  <RotateCw />
                  {t("ai:writing.preview.retry")}
                </Button>
                {hasText && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    aria-pressed={editing}
                    onClick={() => setEditing((value) => !value)}
                  >
                    {editing ? <Eye /> : <Pencil />}
                    {t(
                      editing
                        ? "ai:writing.preview.showPreview"
                        : "ai:writing.preview.edit",
                    )}
                  </Button>
                )}
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={ai.discard}
                >
                  {t("ai:writing.preview.discard")}
                </Button>
              </>
            )}
            {status === "done" && hasText && (
              <AiFeedbackButtons
                workspaceId={ai.workspaceId}
                feature="editor_assist"
                meta={ai.meta}
                answerKey={ai.meta}
              />
            )}
            <span className="ms-auto text-muted-foreground text-xs">
              {t("ai:writing.preview.note")}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
