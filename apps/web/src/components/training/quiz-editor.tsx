import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { QuestionDraftsButton } from "@/components/ai-people/question-drafts";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type { QuestionDraft } from "@/fetchers/ai/people";
import type { Question, QuestionKind } from "@/fetchers/training/training";
import { useCourseMutations } from "@/hooks/mutations/training/use-training-mutations";
import { toast } from "@/lib/toast";
import { useKindLabels } from "./training-ui";

type Draft = {
  key: string;
  id?: string;
  kind: QuestionKind;
  prompt: string;
  options: { id: string; text: string }[];
  correct: string[];
};

const MAX_QUESTIONS = 100;
const MAX_OPTIONS = 10;

/** Option ids the API accepts: letters, digits, "-" and "_". */
const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);

const blank = (): Draft => ({
  key: newId(),
  kind: "single",
  prompt: "",
  options: [
    { id: newId(), text: "" },
    { id: newId(), text: "" },
  ],
  correct: [],
});

/** A question the trainer approved, as one more unsaved question. */
const fromApproved = (question: QuestionDraft): Draft => ({
  key: newId(),
  kind: question.kind,
  prompt: question.prompt,
  options: question.options.map((option) => ({ ...option })),
  correct: [...question.correct],
});

/** The question as another kind, keeping what still makes sense. */
export function changeKind(draft: Draft, kind: QuestionKind): Partial<Draft> {
  return {
    kind,
    // True and false are answers of their own, never one of the options.
    correct:
      kind === "true_false" || draft.kind === "true_false"
        ? []
        : kind === "single"
          ? draft.correct.slice(0, 1)
          : draft.correct,
    options:
      kind !== "true_false" && draft.options.length < 2
        ? [
            { id: newId(), text: "" },
            { id: newId(), text: "" },
          ]
        : draft.options,
  };
}

/** Why a question can't be saved yet, or null (the API checks again). */
export function draftProblem(draft: Draft): string | null {
  if (!draft.prompt.trim()) return "prompt";
  if (draft.kind === "true_false") {
    return draft.correct.length === 1 ? null : "answer";
  }
  if (draft.options.length < 2) return "options";
  if (draft.options.some((option) => !option.text.trim())) return "optionText";
  if (draft.kind === "single" && draft.correct.length !== 1) return "answer";
  if (draft.kind === "multiple" && draft.correct.length < 1) return "answer";
  return null;
}

/** The whole quiz in one form: saved together, as the API replaces it. */
export function QuizEditor({
  workspaceId,
  courseId,
  questions,
  approved = [],
  hasPages = false,
  onDone,
}: {
  workspaceId: string;
  courseId: string;
  questions: readonly Question[];
  /** Approved drafts to start with, after the course's own questions. */
  approved?: readonly QuestionDraft[];
  /** The course has pages that questions can be drafted from. */
  hasPages?: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const save = useCourseMutations(workspaceId, courseId).questions;
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const list: Draft[] = [
      ...questions.map((question) => ({
        key: question.id,
        id: question.id,
        kind: question.kind,
        prompt: question.prompt,
        options: question.options.map((option) => ({ ...option })),
        correct: [...(question.correct ?? [])],
      })),
      ...approved.map(fromApproved),
    ].slice(0, MAX_QUESTIONS);
    return list.length ? list : [blank()];
  });
  const [showProblems, setShowProblems] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (key: string, patch: Partial<Draft>) =>
    setDrafts((list) =>
      list.map((one) => (one.key === key ? { ...one, ...patch } : one)),
    );
  const move = (index: number, by: number) =>
    setDrafts((list) => {
      const next = [...list];
      const [one] = next.splice(index, 1);
      if (one) next.splice(index + by, 0, one);
      return next;
    });
  const problems = drafts.map(draftProblem);

  const submit = async () => {
    if (problems.some(Boolean)) {
      setShowProblems(true);
      return;
    }
    setError(null);
    try {
      await save.mutateAsync({
        questions: drafts.map(({ id, kind, prompt, options, correct }) => ({
          ...(id ? { id } : {}),
          kind,
          prompt: prompt.trim(),
          options:
            kind === "true_false"
              ? []
              : options.map((option) => ({
                  id: option.id,
                  text: option.text.trim(),
                })),
          correct,
        })),
      });
      toast.success(t("training:quiz.saved"));
      onDone();
    } catch (caught) {
      setError(errorText(caught, t("training:failed")));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {drafts.map((draft, index) => (
          <li key={draft.key}>
            <QuestionForm
              draft={draft}
              index={index}
              count={drafts.length}
              problem={showProblems ? problems[index] : null}
              onChange={(patch) => change(draft.key, patch)}
              onMove={(by) => move(index, by)}
              onRemove={() =>
                setDrafts((list) => list.filter((one) => one.key !== draft.key))
              }
            />
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" className="text-destructive-foreground text-sm">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={drafts.length >= MAX_QUESTIONS}
          onClick={() => setDrafts((list) => [...list, blank()])}
        >
          <Plus aria-hidden />
          {t("training:quiz.addQuestion")}
        </Button>
        {drafts.length < MAX_QUESTIONS && (
          <QuestionDraftsButton
            workspaceId={workspaceId}
            courseId={courseId}
            hasPages={hasPages}
            onApprove={(list) =>
              setDrafts((current) =>
                [
                  // The empty question a new quiz starts with makes room.
                  ...current.filter(
                    (one) =>
                      one.id ||
                      one.prompt.trim() ||
                      one.options.some((option) => option.text.trim()),
                  ),
                  ...list.map(fromApproved),
                ].slice(0, MAX_QUESTIONS),
              )
            }
          />
        )}
        <div className="ms-auto flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={onDone}>
            {t("training:cancel")}
          </Button>
          <Button
            size="sm"
            loading={save.isPending}
            onClick={() => void submit()}
          >
            {t("training:quiz.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function QuestionForm({
  draft,
  index,
  count,
  problem,
  onChange,
  onMove,
  onRemove,
}: {
  draft: Draft;
  index: number;
  count: number;
  problem: string | null;
  onChange: (patch: Partial<Draft>) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kinds = useKindLabels();
  const problemText: Record<string, string> = {
    prompt: t("training:quiz.problems.prompt"),
    options: t("training:quiz.problems.options"),
    optionText: t("training:quiz.problems.optionText"),
    answer: t("training:quiz.problems.answer"),
  };
  const toggleRight = (optionId: string, on: boolean) =>
    onChange({
      correct: on
        ? [...draft.correct, optionId]
        : draft.correct.filter((one) => one !== optionId),
    });

  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3">
      <legend className="sr-only">
        {t("training:quiz.questionNumber", { number: index + 1 })}
      </legend>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-sm">
          {t("training:quiz.questionNumber", { number: index + 1 })}
        </span>
        <OptionSelect
          size="sm"
          label={t("training:quiz.kindLabel")}
          value={draft.kind}
          onChange={(next) =>
            next && onChange(changeKind(draft, next as QuestionKind))
          }
          options={(["single", "multiple", "true_false"] as const).map(
            (kind) => ({ value: kind, label: kinds[kind] }),
          )}
        />
        <div className="ms-auto flex items-center">
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={index === 0}
            aria-label={t("training:quiz.moveUp")}
            title={t("training:quiz.moveUp")}
            onClick={() => onMove(-1)}
          >
            <ArrowUp aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            disabled={index === count - 1}
            aria-label={t("training:quiz.moveDown")}
            title={t("training:quiz.moveDown")}
            onClick={() => onMove(1)}
          >
            <ArrowDown aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("training:quiz.removeQuestion")}
            title={t("training:quiz.removeQuestion")}
            onClick={onRemove}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-prompt`}>{t("training:quiz.prompt")}</Label>
        <Textarea
          id={`${id}-prompt`}
          rows={2}
          maxLength={1000}
          value={draft.prompt}
          onChange={(event) => onChange({ prompt: event.target.value })}
        />
      </div>
      {draft.kind === "true_false" ? (
        <RadioGroup
          aria-label={t("training:quiz.rightAnswer")}
          value={draft.correct[0] ?? ""}
          onValueChange={(value) => onChange({ correct: [String(value)] })}
          className="flex flex-wrap gap-4"
        >
          {(["true", "false"] as const).map((value) => (
            <Label key={value} className="flex items-center gap-2 font-normal">
              <Radio value={value} />
              {value === "true"
                ? t("training:quiz.true")
                : t("training:quiz.false")}
            </Label>
          ))}
        </RadioGroup>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground text-xs">
            {draft.kind === "single"
              ? t("training:quiz.markOne")
              : t("training:quiz.markAll")}
          </p>
          <OptionList
            single={draft.kind === "single"}
            label={t("training:quiz.rightAnswer")}
            value={draft.correct[0] ?? ""}
            onPick={(optionId) => onChange({ correct: [optionId] })}
          >
            {draft.options.map((option, optionIndex) => {
              const right = draft.correct.includes(option.id);
              const label = t("training:quiz.optionNumber", {
                number: optionIndex + 1,
              });
              return (
                <li key={option.id} className="flex items-center gap-2">
                  {draft.kind === "single" ? (
                    <Radio
                      value={option.id}
                      aria-label={t("training:quiz.markRight", { label })}
                    />
                  ) : (
                    <Checkbox
                      checked={right}
                      aria-label={t("training:quiz.markRight", { label })}
                      onCheckedChange={(on) => toggleRight(option.id, on)}
                    />
                  )}
                  <Input
                    aria-label={label}
                    maxLength={500}
                    value={option.text}
                    onChange={(event) =>
                      onChange({
                        options: draft.options.map((one) =>
                          one.id === option.id
                            ? { ...one, text: event.target.value }
                            : one,
                        ),
                      })
                    }
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={draft.options.length <= 2}
                    aria-label={t("training:quiz.removeOption", { label })}
                    title={t("training:quiz.removeOption", { label })}
                    onClick={() =>
                      onChange({
                        options: draft.options.filter(
                          (one) => one.id !== option.id,
                        ),
                        correct: draft.correct.filter(
                          (one) => one !== option.id,
                        ),
                      })
                    }
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              );
            })}
          </OptionList>
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            disabled={draft.options.length >= MAX_OPTIONS}
            onClick={() =>
              onChange({
                options: [...draft.options, { id: newId(), text: "" }],
              })
            }
          >
            <Plus aria-hidden />
            {t("training:quiz.addOption")}
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-destructive-foreground text-xs">
          {problemText[problem]}
        </p>
      )}
    </fieldset>
  );
}

/** The options' list; one radio group when only one answer is right. */
function OptionList({
  single,
  label,
  value,
  onPick,
  children,
}: {
  single: boolean;
  label: string;
  value: string;
  onPick: (optionId: string) => void;
  children: React.ReactNode;
}) {
  const list = <ul className="flex flex-col gap-2">{children}</ul>;
  if (!single) return list;
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onValueChange={(next) => onPick(String(next))}
    >
      {list}
    </RadioGroup>
  );
}

/** The quiz as a reader sees it; the right answers only for editors. */
export function QuizPreview({ questions }: { questions: readonly Question[] }) {
  const { t } = useTranslation();
  const kinds = useKindLabels();
  return (
    <ol className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card">
      {questions.map((question, index) => (
        <li key={question.id} className="flex flex-col gap-1.5 px-3 py-2.5">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium text-sm">
              {index + 1}. {question.prompt}
            </span>
            <span className="text-muted-foreground text-xs">
              {kinds[question.kind]}
            </span>
          </div>
          <ul className="flex flex-col gap-0.5 ps-4 text-sm">
            {(question.kind === "true_false"
              ? [
                  { id: "true", text: t("training:quiz.true") },
                  { id: "false", text: t("training:quiz.false") },
                ]
              : question.options
            ).map((option) => {
              const right = question.correct?.includes(option.id);
              return (
                <li
                  key={option.id}
                  className={right ? "font-medium" : "text-muted-foreground"}
                >
                  {option.text}
                  {right && (
                    <span className="ms-2 text-success-foreground text-xs">
                      {t("training:quiz.right")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}
