import { CircleCheck, CircleX, SearchX } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import AiMarkdown from "@/components/ai/ai-markdown";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  EmptyState,
  errorText,
  LoadError,
  MetaLine,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { AttemptResult, MyCourse } from "@/fetchers/training/training";
import { useLearnerMutations } from "@/hooks/mutations/training/use-training-mutations";
import { useMyCourse } from "@/hooks/queries/training/use-training";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { StateBadge, trainingLink, useTriesText } from "./training-ui";

type Props = { workspaceId: string; assignmentId: string };

/** Taking one course: read its pages, then hand in the quiz. */
export function LearnPage({ workspaceId, assignmentId }: Props) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="training">
      <PageTitle title={t("training:title")} />
      <LearnLoader
        key={assignmentId}
        workspaceId={workspaceId}
        assignmentId={assignmentId}
      />
    </AppGate>
  );
}

function LearnLoader({ workspaceId, assignmentId }: Props) {
  const { t } = useTranslation();
  const course = useMyCourse(workspaceId, assignmentId);
  const missing =
    course.error instanceof HttpError &&
    (course.error.status === 404 || course.error.status === 403);
  return (
    <Layout>
      {course.data && (
        <PageTitle title={`${course.data.title} · ${t("training:title")}`} />
      )}
      <Layout.TopBar
        title={t("training:title")}
        back={
          <TopBarBack
            label={t("training:learn.back")}
            link={trainingLink(workspaceId, "my")}
          />
        }
      />
      <Layout.Content>
        {course.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("training:learn.notFoundTitle")}
            description={t("training:learn.notFoundDescription")}
          />
        ) : course.data ? (
          <CourseReader
            workspaceId={workspaceId}
            assignmentId={assignmentId}
            course={course.data}
          />
        ) : (
          <LoadError onRetry={() => void course.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function CourseReader({
  workspaceId,
  assignmentId,
  course,
}: Props & { course: MyCourse }) {
  const { t } = useTranslation();
  const tries = useTriesText();
  const { attempt, read } = useLearnerMutations(workspaceId, assignmentId);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<AttemptResult | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const done = course.state === "done";
  const hasQuiz = course.questions.length > 0;
  const answered = course.questions.every(
    (question) => (answers[question.id]?.length ?? 0) > 0,
  );
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("training:failed")));

  const handIn = () =>
    attempt.mutate(answers, {
      onSuccess: (outcome) => {
        setResult(outcome);
        setAnswers({});
        // The result shows above the pages; the button sits under the quiz.
        top.current?.scrollIntoView({ block: "start" });
      },
      onError: failed,
    });

  return (
    <div
      ref={top}
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-4 md:px-6 md:py-6"
    >
      <header className="space-y-2">
        <h1 className="break-words font-semibold text-xl tracking-tight">
          {course.title}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <StateBadge
            state={course.state}
            dueOn={course.dueOn}
            completedOn={course.completedOn}
          />
          <MetaLine
            parts={[
              course.estimatedMinutes
                ? t("training:minutes", { count: course.estimatedMinutes })
                : null,
              hasQuiz && !done
                ? t("training:learn.passMark", { value: course.passMark })
                : null,
              hasQuiz && !done
                ? tries(course.attemptsLeft, course.maxAttempts)
                : null,
              done && course.score !== null
                ? t("training:learn.yourScore", { value: course.score })
                : null,
            ]}
          />
        </div>
        {course.description && (
          <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm">
            {course.description}
          </p>
        )}
        {course.note && (
          <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-card px-3 py-2.5 text-sm">
            {course.note}
          </p>
        )}
      </header>

      {result && <ResultBanner result={result} max={course.maxAttempts} />}

      {course.pages.map((page, index) => (
        <RecordSection
          key={page.id}
          id={`learn-page-${page.id}`}
          title={`${index + 1}. ${
            page.missing
              ? t("training:pages.unavailable")
              : page.title || t("training:pages.untitled")
          }`}
        >
          {!page.missing && page.controlled && (
            <p className="mb-2 text-muted-foreground text-xs">
              {t("training:pages.controlled", {
                number: page.controlled.number,
                revision: page.controlled.revision,
              })}
            </p>
          )}
          {!page.missing && page.markdown?.trim() ? (
            <div className="rounded-lg border border-border bg-card px-4 py-3">
              <AiMarkdown text={page.markdown} safeLinks />
            </div>
          ) : (
            <SectionEmpty>
              {page.missing
                ? t("training:learn.pageClosed")
                : t("training:learn.pageEmpty")}
            </SectionEmpty>
          )}
        </RecordSection>
      ))}

      {hasQuiz && !done && (
        <RecordSection id="learn-quiz" title={t("training:quiz.title")}>
          {course.attemptsLeft === 0 ? (
            <SectionEmpty>{t("training:learn.noTries")}</SectionEmpty>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                handIn();
              }}
            >
              <ol className="flex flex-col gap-4">
                {course.questions.map((question, index) => (
                  <li key={question.id}>
                    <QuestionField
                      question={question}
                      number={index + 1}
                      value={answers[question.id] ?? []}
                      onChange={(value) =>
                        setAnswers((all) => ({ ...all, [question.id]: value }))
                      }
                    />
                  </li>
                ))}
              </ol>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  disabled={!answered}
                  loading={attempt.isPending}
                >
                  {t("training:learn.handIn")}
                </Button>
                {!answered && (
                  <span className="text-muted-foreground text-xs">
                    {t("training:learn.answerAll")}
                  </span>
                )}
              </div>
            </form>
          )}
        </RecordSection>
      )}

      {!hasQuiz && !done && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            loading={read.isPending}
            onClick={() =>
              read.mutate(undefined, {
                onSuccess: () => toast.success(t("training:learn.readDone")),
                onError: failed,
              })
            }
          >
            <CircleCheck aria-hidden />
            {t("training:learn.markRead")}
          </Button>
          <span className="text-muted-foreground text-xs">
            {t("training:learn.markReadHint")}
          </span>
        </div>
      )}
    </div>
  );
}

function ResultBanner({
  result,
  max,
}: {
  result: AttemptResult;
  max: number | null;
}) {
  const { t } = useTranslation();
  const tries = useTriesText();
  const Icon = result.passed ? CircleCheck : CircleX;
  return (
    <div
      role="status"
      className={
        result.passed
          ? "flex items-start gap-3 rounded-lg border border-success/40 bg-success/8 px-4 py-3"
          : "flex items-start gap-3 rounded-lg border border-destructive/40 bg-destructive/8 px-4 py-3"
      }
    >
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium text-sm">
          {result.passed
            ? t("training:learn.passed", { value: result.score })
            : t("training:learn.notPassed", {
                value: result.score,
                mark: result.passMark,
              })}
        </p>
        <MetaLine
          parts={[
            t("training:learn.right", {
              right: result.right,
              count: result.total,
            }),
            result.passed ? null : tries(result.attemptsLeft, max),
          ]}
        />
      </div>
    </div>
  );
}

function QuestionField({
  question,
  number,
  value,
  onChange,
}: {
  question: MyCourse["questions"][number];
  number: number;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const { t } = useTranslation();
  const options =
    question.kind === "true_false"
      ? [
          { id: "true", text: t("training:quiz.true") },
          { id: "false", text: t("training:quiz.false") },
        ]
      : question.options;
  const row =
    "flex min-h-9 items-center gap-3 font-normal pointer-coarse:min-h-11";
  const name = `${number}. ${question.prompt}`;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card px-4 py-3">
      <p className="whitespace-pre-wrap break-words font-medium text-sm">
        {name}
      </p>
      {question.kind === "multiple" ? (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset's legend can't wrap like the prompt does
        <div role="group" aria-label={name} className="flex flex-col">
          <p className="text-muted-foreground text-xs">
            {t("training:learn.pickAll")}
          </p>
          {options.map((option) => (
            <Label key={option.id} className={row}>
              <Checkbox
                checked={value.includes(option.id)}
                onCheckedChange={(on) =>
                  onChange(
                    on
                      ? [...value, option.id]
                      : value.filter((one) => one !== option.id),
                  )
                }
              />
              <span className="min-w-0 break-words">{option.text}</span>
            </Label>
          ))}
        </div>
      ) : (
        <RadioGroup
          aria-label={name}
          value={value[0] ?? ""}
          onValueChange={(next) => onChange([String(next)])}
          className="flex flex-col gap-0"
        >
          {options.map((option) => (
            <Label key={option.id} className={row}>
              <Radio value={option.id} />
              <span className="min-w-0 break-words">{option.text}</span>
            </Label>
          ))}
        </RadioGroup>
      )}
    </div>
  );
}
