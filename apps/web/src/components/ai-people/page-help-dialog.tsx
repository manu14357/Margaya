import { ExternalLink } from "lucide-react";
import { lazy, Suspense, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { DOCS_URL } from "@/constants/urls";
import { streamPageHelp } from "@/fetchers/ai/people";
import { useAiTextStream } from "@/hooks/use-ai-text-stream";
import { resolveSafeLink } from "@/lib/safe-link";

const AiMarkdown = lazy(() => import("@/components/ai/ai-markdown"));

type Source = { title: string; url: string };

/** The guides an answer names, from the stream's first line. */
export function helpSources(meta: unknown): Source[] {
  const list = (meta as { sources?: unknown } | null)?.sources;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (one): one is Source =>
      typeof one?.title === "string" &&
      typeof one?.url === "string" &&
      resolveSafeLink(one.url)?.kind === "web",
  );
}

/**
 * One question about the page that is open, answered from the guides. It
 * explains; it reads no record and changes no setting.
 */
export function PageHelpDialog({
  workspaceId,
  page,
  onClose,
}: {
  workspaceId: string;
  /** The page's name for the API, when it has one. */
  page?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const locale = useAiLocale();
  const { status, text, errorKey, meta, start, stop } = useAiTextStream();
  const [question, setQuestion] = useState("");
  // The guides say nothing about it: an answer of its own, not a failure.
  const [nothing, setNothing] = useState(false);
  const writing = status === "streaming";
  const sources = helpSources(meta);

  const ask = () => {
    const asked = question.trim();
    if (!asked || writing) return;
    setNothing(false);
    void start((handlers) =>
      streamPageHelp(
        { workspaceId, question: asked, locale, ...(page ? { page } : {}) },
        {
          ...handlers,
          onError: (error) => {
            if (error.code === "HTTP_404") setNothing(true);
            handlers.onError?.(error);
          },
        },
      ),
    );
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("ai:people.help.title")}</DialogTitle>
          <DialogDescription>
            {t("ai:people.help.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-question`}>
              {t("ai:people.help.question")}
            </Label>
            <Textarea
              id={`${id}-question`}
              autoFocus
              rows={2}
              maxLength={500}
              placeholder={t("ai:people.help.placeholder")}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  ask();
                }
              }}
            />
          </div>
          <div aria-live="polite" aria-busy={writing} className="text-sm">
            {text ? (
              <Suspense fallback={null}>
                <AiMarkdown text={text} />
              </Suspense>
            ) : writing ? (
              <span className="inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                <Spinner className="size-3" />
                {t("ai:people.help.looking")}
              </span>
            ) : nothing ? (
              <p className="text-muted-foreground">
                {t("ai:people.help.nothing")}{" "}
                <a
                  href={DOCS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  {t("ai:people.help.allGuides")}
                </a>
              </p>
            ) : (
              status === "error" && (
                <p role="alert" className="text-destructive-foreground">
                  {t(errorKey ?? "ai:errors.unknown")}
                </p>
              )
            )}
          </div>
          {text && sources.length > 0 && (
            <div className="space-y-1.5 border-t pt-3">
              <p className="font-medium text-muted-foreground text-xs">
                {t("ai:people.help.sources")}
              </p>
              <ol className="space-y-1 text-sm">
                {sources.map((source, index) => (
                  <li key={source.url} className="flex items-start gap-2">
                    <span className="text-muted-foreground tabular-nums">
                      [{index + 1}]
                    </span>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-w-0 items-start gap-1 break-words underline-offset-4 hover:underline"
                    >
                      <span className="min-w-0">{source.title}</span>
                      <ExternalLink
                        aria-hidden
                        className="mt-1 size-3 shrink-0 text-muted-foreground"
                      />
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("ai:commercial.close")}
          </Button>
          {writing ? (
            <Button type="button" onClick={stop}>
              {t("ai:commercial.stop")}
            </Button>
          ) : (
            <Button type="button" disabled={!question.trim()} onClick={ask}>
              {t("ai:people.help.ask")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
