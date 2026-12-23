import { CircleCheck, CircleX, Clock, FlaskConical } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { WorkspaceRuleTestRun } from "@/fetchers/workspace-rule/workspace-rules";
import { useTestWorkspaceRule } from "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations";
import { draftIssues, draftToInput, type RuleDraft } from "./rule-model";
import { ERROR_KEYS, stepLabel } from "./workspace-rule-runs";

// "Try it" under the rule editor: a dry run of the rule as it is now in the
// editor, saved or not, on one record the person names. The API changes and
// sends nothing; the answer shows the path the rule would take.

type Step = WorkspaceRuleTestRun["steps"][number];

const STATUS_ICON = {
  would_run: CircleCheck,
  yes: CircleCheck,
  would_fail: CircleX,
  no: CircleX,
  waiting: Clock,
} as const;

const STATUS_TONE = {
  would_run: "text-success-foreground",
  yes: "text-success-foreground",
  would_fail: "text-destructive-foreground",
  no: "text-muted-foreground",
  waiting: "text-muted-foreground",
} as const;

const STATUS_KEYS = {
  would_run: "workspaceRules:test.status.would_run",
  would_fail: "workspaceRules:test.status.would_fail",
  yes: "workspaceRules:test.status.yes",
  no: "workspaceRules:test.status.no",
  waiting: "workspaceRules:test.status.waiting",
} as const;

const BLOCKED_KEYS = {
  RECORD_NOT_FOUND: "workspaceRules:test.blocked.RECORD_NOT_FOUND",
  APP_OFF: "workspaceRules:test.blocked.APP_OFF",
  TRIGGER_FILTER: "workspaceRules:test.blocked.TRIGGER_FILTER",
} as const;

function testInput(draft: RuleDraft, record: string) {
  const { enabled: _unused, name, ...rule } = draftToInput(draft);
  return { ...rule, ...(name ? { name } : {}), record: record.trim() };
}

function StepRow({ step }: { step: Step }) {
  const { t } = useTranslation();
  const Icon = STATUS_ICON[step.status];
  const errorKey = step.error ? ERROR_KEYS[step.error] : undefined;
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
      <span
        className={`inline-flex shrink-0 items-center gap-1 ${STATUS_TONE[step.status]}`}
      >
        <Icon className="size-3.5 self-center" aria-hidden />
        {t(STATUS_KEYS[step.status])}
      </span>
      <span className="font-medium">{stepLabel(step, t)}</span>
      {step.kind === "wait" && step.minutes ? (
        <span className="text-muted-foreground">
          {t("workspaceRules:test.waitMinutes", { count: step.minutes })}
        </span>
      ) : null}
      {step.error ? (
        <span className="text-destructive-foreground">
          {errorKey ? t(errorKey) : step.error}
        </span>
      ) : null}
      {step.preview ? (
        <span className="w-full break-words pl-5 text-muted-foreground">
          {t("workspaceRules:test.preview", { text: step.preview })}
        </span>
      ) : null}
    </li>
  );
}

export function RuleTestPanel({
  workspaceId,
  draft,
  disabled,
}: {
  workspaceId: string;
  draft: RuleDraft;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const test = useTestWorkspaceRule(workspaceId);
  const [record, setRecord] = useState("");
  const [tested, setTested] = useState<{
    key: string;
    result: WorkspaceRuleTestRun;
  } | null>(null);
  const incomplete = draftIssues(draft).length > 0;
  const key = JSON.stringify(testInput(draft, record));
  // An answer is for the rule and record it was asked about; any edit
  // since makes it stale, so it is hidden rather than shown out of date.
  const result = tested?.key === key ? tested.result : null;

  const run = () => {
    if (!record.trim() || incomplete) return;
    test.mutate(testInput(draft, record), {
      onSuccess: (answer) => setTested({ key, result: answer }),
    });
  };

  return (
    <section className="space-y-2 rounded-md border bg-card p-3">
      <h3 className="flex items-center gap-1.5 font-medium text-sm">
        <FlaskConical className="size-4 text-muted-foreground" aria-hidden />
        {t("workspaceRules:test.title")}
      </h3>
      <p className="text-muted-foreground text-xs">
        {incomplete
          ? t("workspaceRules:test.incomplete")
          : t("workspaceRules:test.hint")}
      </p>
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          run();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          {t("workspaceRules:test.record")}
        </label>
        <Input
          id={inputId}
          value={record}
          maxLength={200}
          disabled={disabled}
          placeholder={t("workspaceRules:test.recordPlaceholder")}
          className="h-8 w-full text-sm sm:w-64"
          onChange={(event) => setRecord(event.target.value)}
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          loading={test.isPending}
          disabled={disabled || incomplete || !record.trim()}
        >
          {t("workspaceRules:test.run")}
        </Button>
      </form>
      <div aria-live="polite" className="space-y-1.5">
        {test.isError && !test.isPending ? (
          <p className="text-destructive-foreground text-xs">
            {t("workspaceRules:test.error")}
          </p>
        ) : null}
        {result ? (
          <>
            {result.record ? (
              <p className="text-xs">
                {t("workspaceRules:test.recordFound", {
                  record: [result.record.number, result.record.title]
                    .filter(Boolean)
                    .join(" "),
                })}
              </p>
            ) : null}
            {result.blocked ? (
              <p className="text-muted-foreground text-xs">
                {t(BLOCKED_KEYS[result.blocked])}
              </p>
            ) : result.steps.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                {t("workspaceRules:test.noSteps")}
              </p>
            ) : (
              <ol className="space-y-1">
                {result.steps.map((step) => (
                  // The walk visits each node once, so node ids are unique.
                  <StepRow key={step.node} step={step} />
                ))}
              </ol>
            )}
            <p className="text-muted-foreground text-xs">
              {t("workspaceRules:test.nothingChanged")}
            </p>
          </>
        ) : null}
      </div>
    </section>
  );
}

export default RuleTestPanel;
