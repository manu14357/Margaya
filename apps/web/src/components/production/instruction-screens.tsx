import {
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleCheck,
} from "lucide-react";
import { type ReactNode, type RefObject, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  InstructionRun,
  InstructionRunStep,
} from "@/fetchers/production/instructions";
import { cn } from "@/lib/cn";
import { embedSourceFor } from "@/lib/embed-providers";
import { useAnswerText } from "./instruction-answer";
import { StepModelView } from "./instruction-model-view";
import {
  StepMedia,
  StepText,
  StepVideo,
  useMediaPreview,
} from "./instruction-ui";

type HeadingRef = RefObject<HTMLHeadingElement | null>;

/** Required, and nobody answered or confirmed it yet. */
export const isOpenStep = (step: InstructionRunStep) =>
  step.required && !step.record;

/** One step: its pictures beside its words, or above them on a phone. */
export function InstructionStepScreen({
  step,
  counter,
  headingRef,
  children,
}: {
  step: InstructionRunStep;
  counter: string;
  headingRef: HeadingRef;
  children: ReactNode;
}) {
  // A video we can play fills the screen like a picture; a link is a link.
  const plays =
    step.videoUrl !== null && embedSourceFor(step.videoUrl) !== null;
  const visual = step.media.length > 0 || plays || Boolean(step.model);
  return (
    <div
      className={cn(
        "mx-auto grid w-full gap-5 p-4 sm:p-6",
        visual
          ? "max-w-7xl lg:grid-cols-[minmax(0,3fr)_minmax(20rem,2fr)] lg:items-start lg:gap-8"
          : "max-w-2xl",
      )}
    >
      {visual && <Gallery step={step} video={plays} />}
      <div className="flex min-w-0 flex-col gap-5">
        <div>
          <p className="text-base text-muted-foreground">{counter}</p>
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="break-words font-semibold text-2xl leading-tight outline-none"
          >
            {step.title}
          </h2>
        </div>
        <StepText content={step.content} large />
        {step.videoUrl && !plays && (
          <StepVideo url={step.videoUrl} title={step.title} />
        )}
        {children}
      </div>
    </div>
  );
}

/** The step's pictures and videos, one at a time and as large as fits. */
function Gallery({
  step,
  video,
}: {
  step: InstructionRunStep;
  video: boolean;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const preview = useMediaPreview(step.media);
  // The 3D view comes first, then the pictures, then the video.
  const model = step.model ? 1 : 0;
  const count = model + step.media.length + (video ? 1 : 0);
  const media = step.media[index - model];
  return (
    <div className="flex min-w-0 flex-col gap-2 lg:sticky lg:top-6">
      {step.model && index === 0 ? (
        <StepModelView model={step.model} title={step.title} />
      ) : media ? (
        <figure className="flex flex-col gap-2">
          <StepMedia
            key={media.file.id}
            media={media}
            title={step.title}
            onOpen={() => preview.open(media.file.id)}
            className="h-[32dvh] w-full border border-border bg-muted/40 sm:h-[42dvh] lg:h-[calc(100dvh-17rem)]"
          />
          {media.caption && (
            <figcaption className="break-words text-base text-muted-foreground">
              {media.caption}
            </figcaption>
          )}
        </figure>
      ) : (
        step.videoUrl && <StepVideo url={step.videoUrl} title={step.title} />
      )}
      {count > 1 && (
        <div className="flex items-center justify-center gap-3">
          <Button
            variant="outline"
            size="icon"
            className="size-12 sm:size-12"
            aria-label={t("production:instructions.player.previousMedia")}
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          >
            <ChevronLeft aria-hidden className="rtl:rotate-180" />
          </Button>
          <span
            aria-live="polite"
            className="min-w-28 text-center text-base text-muted-foreground tabular-nums"
          >
            {t("production:instructions.player.media", {
              number: index + 1,
              count,
            })}
          </span>
          <Button
            variant="outline"
            size="icon"
            className="size-12 sm:size-12"
            aria-label={t("production:instructions.player.nextMedia")}
            disabled={index >= count - 1}
            onClick={() => setIndex(index + 1)}
          >
            <ChevronRight aria-hidden className="rtl:rotate-180" />
          </Button>
        </div>
      )}
      {preview.dialog}
    </div>
  );
}

/** Every step with its answer; opening one goes back to it. */
export function InstructionReview({
  run,
  headingRef,
  onOpenStep,
  onDiscard,
}: {
  run: InstructionRun;
  headingRef: HeadingRef;
  onOpenStep: (place: number) => void;
  onDiscard: (() => void) | null;
}) {
  const { t } = useTranslation();
  const open = run.steps.filter(isOpenStep).length;
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 sm:p-6">
      <div className="space-y-1">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="font-semibold text-2xl leading-tight outline-none"
        >
          {run.canRun
            ? t("production:instructions.player.reviewTitle")
            : t("production:instructions.player.overview")}
        </h2>
        <p className="text-base text-muted-foreground">
          {!run.canRun
            ? t("production:instructions.player.readOnly")
            : run.steps.length === 0
              ? t("production:instructions.player.noSteps")
              : open > 0
                ? t("production:instructions.player.openSteps", { count: open })
                : t("production:instructions.player.readyText")}
        </p>
        {run.newerVersion !== null && (
          <p className="text-base text-muted-foreground">
            {t("production:instructions.player.newerVersion", {
              version: run.newerVersion,
              current: run.version,
            })}
          </p>
        )}
      </div>
      <ol className="flex flex-col gap-2">
        {run.steps.map((step, index) => (
          <li key={step.id}>
            <button
              type="button"
              onClick={() => onOpenStep(index)}
              className="flex min-h-14 w-full items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <StepState step={step} />
              <span className="min-w-0 flex-1 break-words font-medium text-base">
                {index + 1}. {step.title}
              </span>
              <StepResult step={step} />
            </button>
          </li>
        ))}
      </ol>
      {onDiscard && (
        <Button
          variant="ghost"
          className="h-11 self-center text-base text-muted-foreground sm:h-11 sm:text-base"
          onClick={onDiscard}
        >
          {t("production:instructions.player.discard")}
        </Button>
      )}
    </div>
  );
}

function StepState({ step }: { step: InstructionRunStep }) {
  if (step.record?.passed === false) {
    return (
      <CircleAlert
        aria-hidden
        className="size-6 shrink-0 text-destructive-foreground"
      />
    );
  }
  return step.record ? (
    <CircleCheck
      aria-hidden
      className="size-6 shrink-0 text-success-foreground"
    />
  ) : (
    <Circle
      aria-hidden
      className={cn(
        "size-6 shrink-0",
        step.required ? "text-foreground" : "text-muted-foreground/60",
      )}
    />
  );
}

/** The answer, or what is missing, at the end of a step's line. */
function StepResult({ step }: { step: InstructionRunStep }) {
  const { t } = useTranslation();
  const answerText = useAnswerText();
  if (step.record) {
    return (
      <Badge
        variant={step.record.passed === false ? "error" : "outline"}
        className="max-w-[45%] shrink-0 text-sm sm:text-sm"
      >
        <span className="truncate">{answerText(step)}</span>
      </Badge>
    );
  }
  return (
    <span
      className={cn(
        "max-w-[45%] shrink-0 text-end text-sm",
        step.required
          ? "font-medium text-destructive-foreground"
          : "text-muted-foreground",
      )}
    >
      {!step.required
        ? t("production:instructions.player.notAnswered")
        : step.checkKind
          ? t("production:instructions.player.required")
          : t("production:instructions.player.requiredConfirm")}
    </span>
  );
}
