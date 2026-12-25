import type { AppKey } from "@margaya/apps";
import { useMutation } from "@tanstack/react-query";
import { Copy, RotateCw, Sparkles, X } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { Button } from "@/components/ui/button";
import type {
  PlantExplanation,
  PlantFact,
  PlantLocale,
} from "@/fetchers/ai/plant";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { cn } from "@/lib/cn";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { toast } from "@/lib/toast";
import { FactList } from "./facts";
import { AskButton, AskProblem, CheckThis, Working } from "./plant-ui";
import { useAskSignal } from "./use-ask-signal";

export type Explained = {
  explanation: PlantExplanation;
  facts: PlantFact[];
};

/**
 * One button that puts figures the server worked out into words, with those
 * figures listed below the text. Nothing runs before it is pressed and
 * nothing is kept. Give it a `key` that names its subject, so that an old
 * answer never stands under another one.
 */
export function Explain({
  workspaceId,
  app,
  label,
  empty,
  run,
  className,
}: {
  workspaceId: string;
  app: AppKey;
  label: string;
  /** Shown when there was nothing to put into words. */
  empty: string;
  run: (locale: PlantLocale, signal: AbortSignal) => Promise<Explained>;
  className?: string;
}) {
  const locale = useAiLocale();
  const { available } = useAiAvailability(null, app);
  const signal = useAskSignal();
  const ask = useMutation({
    // Offline it says so at once, instead of waiting for the connection.
    networkMode: "always",
    mutationFn: () => run(locale, signal.next()),
  });
  if (!available) return null;
  if (ask.isIdle) {
    return (
      <AskButton
        app={app}
        label={label}
        className={className}
        onClick={() => ask.mutate()}
      />
    );
  }
  return (
    <ExplanationCard
      workspaceId={workspaceId}
      title={label}
      empty={empty}
      busy={ask.isPending}
      error={ask.error}
      result={ask.data}
      onAgain={() => ask.mutate()}
      onClose={() => {
        signal.stop();
        ask.reset();
      }}
      className={className}
    />
  );
}

export function ExplanationCard({
  workspaceId,
  title,
  empty,
  busy,
  error,
  result,
  onAgain,
  onClose,
  controls,
  className,
}: {
  workspaceId: string;
  title: string;
  empty: string;
  busy: boolean;
  error: unknown;
  result: Explained | undefined;
  onAgain: () => void;
  onClose: () => void;
  /** Picks what to explain, e.g. another shift. */
  controls?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const heading = useId();
  const words = result?.explanation ? asText(result.explanation) : "";
  const copy = async () => {
    if (await copyToClipboard(words)) toast.success(t("ai:plant.copied"));
    else toast.error(t("ai:plant.copyFailed"));
  };
  return (
    <section
      aria-labelledby={heading}
      aria-busy={busy}
      className={cn(
        "w-full min-w-0 space-y-3 rounded-lg border bg-card px-3 py-3",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Sparkles
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <h3 id={heading} className="min-w-0 flex-1 font-medium text-sm">
          {title}
        </h3>
        {!busy && words && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("ai:plant.copy")}
            title={t("ai:plant.copy")}
            onClick={() => void copy()}
          >
            <Copy aria-hidden />
          </Button>
        )}
        {!busy && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t("ai:writing.preview.retry")}
            title={t("ai:writing.preview.retry")}
            onClick={onAgain}
          >
            <RotateCw aria-hidden />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t("ai:plant.close")}
          title={t("ai:plant.close")}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      {controls}
      <div aria-live="polite">
        {busy ? (
          <Working label={t("ai:plant.reading")} />
        ) : error ? (
          <AskProblem error={error} />
        ) : result ? (
          <Explanation
            workspaceId={workspaceId}
            result={result}
            empty={empty}
          />
        ) : null}
      </div>
    </section>
  );
}

/** The wording as plain text, to paste into a message or a report. */
export function asText({
  summary,
  points,
  next,
}: NonNullable<PlantExplanation>): string {
  return [summary.text, ...[...points, ...next].map(({ text }) => `- ${text}`)]
    .filter(Boolean)
    .join("\n");
}

function Explanation({
  workspaceId,
  result: { explanation, facts },
  empty,
}: {
  workspaceId: string;
  result: Explained;
  empty: string;
}) {
  const { t } = useTranslation();
  const prefix = useId();
  if (facts.length === 0) {
    return <p className="text-muted-foreground text-sm">{empty}</p>;
  }
  const show = (id: string) => {
    const fact = document.getElementById(`${prefix}-${id}`);
    fact?.scrollIntoView({ block: "nearest" });
    fact?.focus({ preventScroll: true });
  };
  const list = (points: NonNullable<PlantExplanation>["points"]) => (
    <ul className="list-disc space-y-1.5 ps-4 text-sm marker:text-muted-foreground">
      {points.map((point) => (
        <li key={`${point.facts.join()}-${point.text}`}>
          <span className="break-words">{point.text}</span>{" "}
          {point.facts.map((id) => (
            <button
              key={id}
              type="button"
              aria-label={t("ai:plant.showFact", { number: id })}
              title={t("ai:plant.showFact", { number: id })}
              onClick={() => show(id)}
              className="ms-0.5 inline-flex min-w-5 items-center justify-center rounded-sm bg-muted px-1 text-[11px] text-muted-foreground tabular-nums hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-7 pointer-coarse:min-w-7"
            >
              {id}
            </button>
          ))}
          {point.unsure && <CheckThis>{t("ai:plant.checkNumber")}</CheckThis>}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="space-y-3">
      {explanation && (
        <div className="space-y-2">
          {explanation.summary.text && (
            <p className="break-words text-sm">{explanation.summary.text}</p>
          )}
          {explanation.summary.unsure && (
            <CheckThis>{t("ai:plant.checkNumber")}</CheckThis>
          )}
          {explanation.points.length > 0 && list(explanation.points)}
          {explanation.next.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="font-medium text-muted-foreground text-xs">
                {t("ai:plant.toCheck")}
              </h4>
              {list(explanation.next)}
            </div>
          )}
          <p className="text-muted-foreground text-xs">
            {t("ai:writing.preview.note")}
          </p>
        </div>
      )}
      <div className="space-y-1.5 border-t pt-2.5">
        <h4 className="font-medium text-muted-foreground text-xs">
          {t("ai:plant.factsTitle")}
        </h4>
        <FactList workspaceId={workspaceId} facts={facts} idPrefix={prefix} />
      </div>
    </div>
  );
}
