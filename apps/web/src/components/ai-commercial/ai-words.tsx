import type { AppKey } from "@margaya/apps";
import type { AiStreamDone, AiStreamHandlers } from "@margaya/libs";
import { Check, Copy, RotateCw, Sparkles, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import {
  type AiHelpLocale,
  type AiHelpTopic,
  streamAiHelp,
} from "@/fetchers/ai/commercial";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { useAiTextStream } from "@/hooks/use-ai-text-stream";
import { cn } from "@/lib/cn";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { toast } from "@/lib/toast";

// The Markdown renderer loads with the first answer.
const loadAiMarkdown = () => import("@/components/ai/ai-markdown");
const AiMarkdown = lazy(loadAiMarkdown);

/** Another module's text: its own stream, and what tells two of them apart. */
export type AiOwnTopic = {
  kind: "own";
  key: string;
  run: (
    locale: AiHelpLocale,
    handlers: AiStreamHandlers & { signal?: AbortSignal },
  ) => Promise<string>;
};

type AiWordsProps = {
  workspaceId: string;
  /** Whose AI switch counts. */
  app: AppKey;
  /** The record's project, when it has one: its AI switch counts too. */
  projectId?: string | null;
  topic: AiHelpTopic | AiOwnTopic;
  /** The button, e.g. "Explain". */
  label: string;
  /** The answer's language; the reader's own by default. */
  locale?: AiHelpLocale;
  /**
   * For a draft: takes the text into the field it is for. It is shown as
   * plain text, the way it will be used.
   */
  onUse?: (text: string) => void;
  /** Offers to copy the answer. */
  copy?: boolean;
  /** Shown as it is written, for a message to send from elsewhere. */
  plain?: boolean;
  /** The button is as low as a line of small text. */
  compact?: boolean;
};

/**
 * One small AI button that puts something the app worked out into words, and
 * the answer below it. Nothing runs before the button is pressed, nothing is
 * kept, and the button is gone while AI is off here.
 */
export function AiWords(props: AiWordsProps) {
  const { available } = useAiAvailability(props.projectId, props.app);
  if (!available) return null;
  // Another subject starts afresh: an old answer never stands under it.
  return <Words key={JSON.stringify([props.topic, props.locale])} {...props} />;
}

function Words({
  workspaceId,
  topic,
  label,
  locale,
  onUse,
  copy,
  plain,
  compact,
}: AiWordsProps) {
  const { t } = useTranslation();
  const own = useAiLocale();
  const stream = useAiTextStream();
  const [unknown, setUnknown] = useState<string[]>([]);
  const { status, text, errorKey } = stream;
  const busy = status === "streaming";
  const ready = status === "done" && text.trim() !== "";

  const run = () => {
    if (!onUse) loadAiMarkdown().catch(() => {});
    setUnknown([]);
    void stream.start((handlers) => {
      const all = {
        ...handlers,
        onDone: (done: AiStreamDone) => {
          handlers.onDone?.(done);
          setUnknown(unknownNumbersOf(done));
        },
      };
      return topic.kind === "own"
        ? topic.run(locale ?? own, all)
        : streamAiHelp(workspaceId, topic, locale ?? own, all);
    });
  };

  if (status === "idle") {
    return (
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className={cn(
          "w-fit text-muted-foreground",
          compact && "h-5 px-1.5 pointer-coarse:h-7 sm:h-5",
        )}
        onClick={run}
      >
        <Sparkles aria-hidden className="size-3" />
        {label}
      </Button>
    );
  }

  const waiting = (
    <span className="inline-flex items-center gap-2 text-muted-foreground text-xs">
      <Spinner className="size-3.5" />
      {t("ai:commercial.writing")}
    </span>
  );
  return (
    <section
      aria-label={label}
      aria-busy={busy}
      className="w-full min-w-0 space-y-2 rounded-md border bg-muted/30 px-2.5 py-2 text-foreground text-sm"
    >
      <div aria-live="polite" className="max-h-80 overflow-y-auto">
        {status === "error" ? (
          <p role="alert" className="text-destructive-foreground">
            {t(errorKey ?? "ai:errors.unknown")}
          </p>
        ) : !text ? (
          status === "done" ? (
            <p className="text-muted-foreground">
              {t("ai:commercial.nothing")}
            </p>
          ) : (
            waiting
          )
        ) : onUse || plain ? (
          <p className="whitespace-pre-line break-words">{text}</p>
        ) : (
          <Suspense fallback={waiting}>
            <AiMarkdown text={text} />
          </Suspense>
        )}
      </div>
      {ready && unknown.length > 0 && (
        <p className="text-warning-foreground text-xs">
          {t("ai:commercial.checkNumbers", { numbers: unknown.join(", ") })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {ready && onUse && (
          <Button
            type="button"
            size="xs"
            onClick={() => {
              onUse(text.trim());
              stream.reset();
            }}
          >
            <Check aria-hidden className="size-3.5" />
            {t("ai:commercial.use")}
          </Button>
        )}
        {ready && copy && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={async () => {
              if (await copyToClipboard(text.trim())) {
                toast.success(t("ai:commercial.copied"));
              } else toast.error(t("ai:commercial.copyFailed"));
            }}
          >
            <Copy aria-hidden className="size-3.5" />
            {t("ai:commercial.copy")}
          </Button>
        )}
        {!busy && (
          <Button type="button" size="xs" variant="ghost" onClick={run}>
            <RotateCw aria-hidden className="size-3.5" />
            {t("ai:commercial.again")}
          </Button>
        )}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={busy ? stream.stop : stream.reset}
        >
          <X aria-hidden className="size-3.5" />
          {busy ? t("ai:commercial.stop") : t("ai:commercial.close")}
        </Button>
      </div>
    </section>
  );
}

/** Numbers the API could not find in the facts, from the closing event. */
export function unknownNumbersOf(done: unknown): string[] {
  const list = (done as { unknownNumbers?: unknown } | null)?.unknownNumbers;
  return Array.isArray(list)
    ? list.filter((one): one is string => typeof one === "string")
    : [];
}
