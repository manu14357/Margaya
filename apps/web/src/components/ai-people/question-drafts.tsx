import { useMutation } from "@tanstack/react-query";
import { Check, Sparkles, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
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
import {
  draftQuestions,
  type QuestionDraft,
  type QuestionSource,
} from "@/fetchers/ai/people";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { aiErrorKey } from "@/lib/ai/format";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { SourcePicker } from "./source-picker";

const COUNTS = ["3", "5", "10"] as const;

type Props = {
  workspaceId: string;
  courseId: string;
  /** The course has pages to write questions from. */
  hasPages: boolean;
  /** Questions the trainer said yes to, for the quiz editor. */
  onApprove: (questions: QuestionDraft[]) => void;
};

/**
 * Draft quiz questions from a text. The trainer says yes or no to every one;
 * the approved ones go into the quiz editor, where nothing counts until the
 * quiz is saved.
 */
export function QuestionDraftsButton(props: Props) {
  const { t } = useTranslation();
  const { available } = useAiAvailability(null, "training");
  const [open, setOpen] = useState(false);
  if (!available) return null;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <Sparkles aria-hidden />
        {t("ai:people.quiz.draft")}
      </Button>
      {open && <DraftsDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function DraftsDialog({
  workspaceId,
  courseId,
  hasPages,
  onApprove,
  onClose,
}: Props & { onClose: () => void }) {
  const { t } = useTranslation();
  const id = useId();
  const locale = useAiLocale();
  const [source, setSource] = useState<QuestionSource | null>(
    hasPages ? { type: "course" } : null,
  );
  const [count, setCount] = useState<string>("5");
  const [answers, setAnswers] = useState<Record<number, boolean>>({});
  const draft = useMutation({
    networkMode: "always",
    mutationFn: draftQuestions,
    onSuccess: () => setAnswers({}),
  });
  const drafts = draft.data?.questions ?? null;
  const approved = (drafts ?? []).filter((_, index) => answers[index]);
  const open = (drafts ?? []).length - Object.keys(answers).length;

  const write = () => {
    if (!source) return;
    draft.mutate({
      workspaceId,
      courseId,
      source,
      count: Number(count),
      locale,
    });
  };

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("ai:people.quiz.title")}</DialogTitle>
          <DialogDescription>
            {t("ai:people.quiz.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {drafts === null ? (
            <>
              <SourcePicker
                workspaceId={workspaceId}
                coursePages={hasPages}
                onChange={setSource}
              />
              <FormField id={`${id}-count`} label={t("ai:people.quiz.count")}>
                <OptionSelect
                  id={`${id}-count`}
                  value={count}
                  onChange={(next) => next && setCount(next)}
                  options={COUNTS.map((value) => ({ value, label: value }))}
                />
              </FormField>
            </>
          ) : drafts.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("ai:people.quiz.none")}
            </p>
          ) : (
            <ol className="space-y-3">
              {drafts.map((one, index) => (
                <DraftCard
                  // biome-ignore lint/suspicious/noArrayIndexKey: one fixed list per answer
                  key={index}
                  number={index + 1}
                  draft={one}
                  answer={answers[index]}
                  onAnswer={(yes) =>
                    setAnswers((list) => ({ ...list, [index]: yes }))
                  }
                />
              ))}
            </ol>
          )}
          {draft.data?.truncated && (
            <p className="text-warning-foreground text-xs">
              {t("ai:people.source.truncated")}
            </p>
          )}
          {draft.isError && (
            <p role="alert" className="text-destructive-foreground text-sm">
              {draft.error instanceof HttpError && draft.error.status === 422
                ? t("ai:people.source.noText")
                : t(aiErrorKey(draft.error))}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          {drafts !== null && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                draft.reset();
                // The picker starts over, on the course's own pages.
                setSource(hasPages ? { type: "course" } : null);
              }}
            >
              {t("ai:commercial.again")}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            {t("training:cancel")}
          </Button>
          {drafts === null ? (
            <Button
              type="button"
              disabled={!source}
              loading={draft.isPending}
              onClick={write}
            >
              {t("ai:people.quiz.write")}
            </Button>
          ) : (
            drafts.length > 0 && (
              <Button
                type="button"
                disabled={approved.length === 0 || open > 0}
                onClick={() => {
                  onApprove(approved);
                  onClose();
                }}
              >
                {open > 0
                  ? t("ai:people.quiz.left", { count: open })
                  : t("ai:people.quiz.add", { count: approved.length })}
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DraftCard({
  number,
  draft,
  answer,
  onAnswer,
}: {
  number: number;
  draft: QuestionDraft;
  answer: boolean | undefined;
  onAnswer: (yes: boolean) => void;
}) {
  const { t } = useTranslation();
  const options =
    draft.kind === "true_false"
      ? [
          { id: "true", text: t("training:quiz.true") },
          { id: "false", text: t("training:quiz.false") },
        ]
      : draft.options;
  return (
    <li
      className={cn(
        "space-y-2 rounded-md border bg-card px-3 py-2.5 text-sm",
        answer === false && "opacity-60",
      )}
    >
      <div className="flex items-start gap-2">
        <span className="text-muted-foreground tabular-nums">{number}.</span>
        <p className="min-w-0 flex-1 break-words font-medium">{draft.prompt}</p>
        {!draft.sure && <Badge variant="warning">{t("ai:people.check")}</Badge>}
      </div>
      <ul className="space-y-1">
        {options.map((option) => {
          const right = draft.correct.includes(option.id);
          return (
            <li key={option.id} className="flex items-start gap-2">
              <Check
                aria-hidden
                className={cn(
                  "mt-0.5 size-3.5 shrink-0 text-success-foreground",
                  !right && "invisible",
                )}
              />
              <span className="min-w-0 break-words">
                {option.text}
                {right && (
                  <span className="sr-only"> ({t("training:quiz.right")})</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="break-words text-muted-foreground text-xs">
        {draft.quote
          ? t("ai:people.quiz.proof", {
              quote: draft.quote,
              title: draft.sourceTitle ?? "",
            })
          : t("ai:people.quiz.noProof")}
      </p>
      <div className="flex gap-1">
        <Button
          type="button"
          size="xs"
          variant={answer === true ? "default" : "outline"}
          aria-pressed={answer === true}
          onClick={() => onAnswer(true)}
        >
          <Check aria-hidden />
          {t("ai:people.quiz.approve")}
        </Button>
        <Button
          type="button"
          size="xs"
          variant={answer === false ? "secondary" : "ghost"}
          aria-pressed={answer === false}
          onClick={() => onAnswer(false)}
        >
          <X aria-hidden />
          {t("ai:people.quiz.skip")}
        </Button>
      </div>
    </li>
  );
}
