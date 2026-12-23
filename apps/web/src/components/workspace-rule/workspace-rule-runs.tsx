import { Link } from "@tanstack/react-router";
import {
  CircleAlert,
  CircleCheck,
  CircleSlash,
  Clock,
  History,
  Power,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsEmptyState } from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { ErrorDisplay } from "@/components/ui/error-display";
import { Skeleton } from "@/components/ui/skeleton";
import type { WorkspaceRuleRun } from "@/fetchers/workspace-rule/workspace-rules";
import {
  useRetryWorkspaceRuleRun,
  useUpdateWorkspaceRule,
} from "@/hooks/mutations/workspace-rule/use-workspace-rule-mutations";
import {
  useWorkspaceRuleRuns,
  useWorkspaceRules,
} from "@/hooks/queries/workspace-rule/use-workspace-rules";
import { formatRelativeTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { CONDITION_LABEL_KEYS } from "./flow-model";
import { ACTION_LABEL_KEYS, type ActionType } from "./rule-model";

// The latest runs: rule, record, outcome, and why a run was skipped. The
// outcome is an icon plus a word, never colour alone.

const OUTCOME_ICON = {
  success: CircleCheck,
  partial: CircleAlert,
  failed: CircleAlert,
  skipped: CircleSlash,
  waiting: Clock,
} as const;

const OUTCOME_TONE = {
  success: "text-muted-foreground",
  partial: "text-warning-foreground",
  failed: "text-destructive-foreground",
  skipped: "text-muted-foreground",
  waiting: "text-muted-foreground",
} as const;

const OUTCOME_KEYS = {
  success: "workspaceRules:outcomes.success",
  partial: "workspaceRules:outcomes.partial",
  failed: "workspaceRules:outcomes.failed",
  skipped: "workspaceRules:outcomes.skipped",
  waiting: "workspaceRules:outcomes.waiting",
} as const;

/** What a retry says: how the new run went, not only that it ran. */
const RETRY_TOAST = {
  success: { tone: "success", key: "workspaceRules:history.retryDone" },
  waiting: { tone: "success", key: "workspaceRules:history.retryWaiting" },
  partial: { tone: "error", key: "workspaceRules:history.retryPartial" },
  failed: { tone: "error", key: "workspaceRules:history.retryFailed" },
  skipped: { tone: "error", key: "workspaceRules:history.retrySkipped" },
} as const;

const STEP_STATUS_KEYS = {
  applied: "workspaceRules:history.steps.applied",
  unchanged: "workspaceRules:history.steps.unchanged",
  failed: "workspaceRules:history.steps.failed",
  yes: "workspaceRules:history.steps.yes",
  no: "workspaceRules:history.steps.no",
  waiting: "workspaceRules:history.steps.waiting",
} as const;

export const ERROR_KEYS: Record<string, string> = {
  NO_RULE_OWNER: "workspaceRules:errors.NO_RULE_OWNER",
  RECORD_HIDDEN: "workspaceRules:errors.RECORD_HIDDEN",
  LOOP_DEPTH: "workspaceRules:errors.LOOP_DEPTH",
  RATE_LIMITED: "workspaceRules:errors.RATE_LIMITED",
  INTERNAL_ERROR: "workspaceRules:errors.INTERNAL_ERROR",
  NOT_ALLOWED: "workspaceRules:errors.NOT_ALLOWED",
  PROJECT_NOT_FOUND: "workspaceRules:errors.PROJECT_NOT_FOUND",
  COLUMN_NOT_FOUND: "workspaceRules:errors.COLUMN_NOT_FOUND",
  NO_TASK: "workspaceRules:errors.NO_TASK",
  LINK_FAILED: "workspaceRules:errors.LINK_FAILED",
  NOT_FOUND: "workspaceRules:errors.NOT_FOUND",
  REJECTED: "workspaceRules:errors.REJECTED",
  RECORD_GONE: "workspaceRules:errors.RECORD_GONE",
  RULE_OFF: "workspaceRules:errors.RULE_OFF",
  RULE_UNREADABLE: "workspaceRules:errors.RULE_UNREADABLE",
  FLOW_CHANGED: "workspaceRules:errors.FLOW_CHANGED",
  APP_OFF: "workspaceRules:errors.APP_OFF",
  CONDITION_FAILED: "workspaceRules:errors.CONDITION_FAILED",
  CHAT_NOT_FOUND: "workspaceRules:errors.CHAT_NOT_FOUND",
  CHAT_OFF: "workspaceRules:errors.CHAT_OFF",
  CHAT_NOT_CONFIGURED: "workspaceRules:errors.CHAT_NOT_CONFIGURED",
  CHAT_SEND_FAILED: "workspaceRules:errors.CHAT_SEND_FAILED",
  WEBHOOK_NOT_FOUND: "workspaceRules:errors.WEBHOOK_NOT_FOUND",
  WEBHOOK_OFF: "workspaceRules:errors.WEBHOOK_OFF",
};

export function stepLabel(
  step: Pick<WorkspaceRuleRun["steps"][number], "kind" | "type">,
  t: (key: string) => string,
): string {
  if (step.kind === "wait") return t("workspaceRules:canvas.kinds.wait");
  if (step.kind === "condition") {
    return step.type in CONDITION_LABEL_KEYS
      ? t(CONDITION_LABEL_KEYS[step.type as keyof typeof CONDITION_LABEL_KEYS])
      : step.type;
  }
  const key = actionLabelKey(step.type);
  return key ? t(key) : step.type;
}

function actionLabelKey(type: string): string | null {
  return type in ACTION_LABEL_KEYS
    ? ACTION_LABEL_KEYS[type as ActionType]
    : null;
}

function RunRow({
  run,
  workspaceId,
  ruleEnabled,
}: {
  run: WorkspaceRuleRun;
  workspaceId: string;
  ruleEnabled: boolean;
}) {
  const { t, i18n } = useTranslation();
  const retry = useRetryWorkspaceRuleRun(workspaceId);
  const update = useUpdateWorkspaceRule(workspaceId);
  const canRetry = run.outcome === "failed" || run.outcome === "partial";
  const Icon = OUTCOME_ICON[run.outcome];
  const failed = run.actions.filter((action) => action.status === "failed");
  // A retry starts the rule from the top: what worked happens again.
  const done = run.actions.filter((action) => action.status === "applied");
  const [asking, setAsking] = useState(false);
  const runAgain = () =>
    retry.mutate(run.id, {
      onSuccess: (next) => {
        setAsking(false);
        const { tone, key } = RETRY_TOAST[next.outcome];
        toast[tone](t(key));
      },
      onError: (error) => {
        setAsking(false);
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : t("workspaceRules:toast.saveError"),
        );
      },
    });
  const errorKey = run.error ? ERROR_KEYS[run.error] : undefined;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs">
      <span
        className={`inline-flex shrink-0 items-center gap-1 ${OUTCOME_TONE[run.outcome]}`}
      >
        <Icon className="size-3.5" aria-hidden />
        {t(OUTCOME_KEYS[run.outcome])}
      </span>
      <span className="min-w-0 truncate font-medium">{run.ruleName}</span>
      {run.record ? (
        <Link
          to={`/dashboard/workspace/${workspaceId}/${run.record.path}`}
          className="min-w-0 flex-1 truncate text-muted-foreground hover:text-foreground hover:underline"
        >
          {[run.record.number, run.record.title].filter(Boolean).join(" ")}
        </Link>
      ) : (
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {t("workspaceRules:history.hiddenRecord")}
        </span>
      )}
      <span className="ms-auto shrink-0 text-muted-foreground tabular-nums">
        {formatRelativeTime(run.createdAt, i18n?.resolvedLanguage)}
      </span>
      {errorKey && (
        <span className="w-full text-muted-foreground">{t(errorKey)}</span>
      )}
      {failed.length > 0 && (
        <span className="w-full text-muted-foreground">
          {t("workspaceRules:history.failedActions", {
            actions: failed
              .map((action) => {
                const key = actionLabelKey(action.type);
                return key ? t(key) : action.type;
              })
              .join(", "),
          })}
        </span>
      )}
      {run.retryOf && (
        <span className="w-full text-muted-foreground">
          {t("workspaceRules:history.retried")}
        </span>
      )}
      {run.steps.length > 0 && (
        <details className="w-full">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
            {t("workspaceRules:history.showSteps", {
              count: run.steps.length,
            })}
          </summary>
          <ol className="mt-1 space-y-0.5 ps-4">
            {run.steps.map((step, index) => (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: steps in run order
                key={index}
                className="flex flex-wrap gap-x-2"
              >
                <span>{stepLabel(step, t)}</span>
                <span className="text-muted-foreground">
                  {t(STEP_STATUS_KEYS[step.status])}
                </span>
                {step.error && ERROR_KEYS[step.error] && (
                  <span className="text-muted-foreground">
                    {t(ERROR_KEYS[step.error] as string)}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
      {canRetry && (
        <span className="flex w-full flex-wrap gap-1">
          <Button
            variant="outline"
            size="xs"
            loading={retry.isPending}
            onClick={() => (done.length > 0 ? setAsking(true) : runAgain())}
          >
            <RotateCcw />
            {t("workspaceRules:history.retry")}
          </Button>
          {ruleEnabled && (
            <Button
              variant="ghost"
              size="xs"
              loading={update.isPending}
              onClick={() =>
                update.mutate(
                  { ruleId: run.ruleId, patch: { enabled: false } },
                  {
                    onSuccess: () =>
                      toast.success(t("workspaceRules:history.turnedOff")),
                    onError: () =>
                      toast.error(t("workspaceRules:toast.saveError")),
                  },
                )
              }
            >
              <Power />
              {t("workspaceRules:history.turnOff")}
            </Button>
          )}
        </span>
      )}
      <AlertDialog
        open={asking}
        onOpenChange={(open) => !open && !retry.isPending && setAsking(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("workspaceRules:history.retryTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("workspaceRules:history.retryDescription", {
                actions: done
                  .map((action) => {
                    const key = actionLabelKey(action.type);
                    return key ? t(key) : action.type;
                  })
                  .join(", "),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              disabled={retry.isPending}
              onClick={() => setAsking(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button loading={retry.isPending} onClick={runAgain}>
              {t("workspaceRules:history.retry")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export function WorkspaceRuleRuns({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const runs = useWorkspaceRuleRuns(workspaceId);
  const rules = useWorkspaceRules(workspaceId);
  const enabled = new Set(
    (rules.data?.rules ?? [])
      .filter((rule) => rule.enabled)
      .map((rule) => rule.id),
  );
  if (runs.isLoading) {
    return (
      <div className="space-y-2 rounded-md border bg-card p-3" aria-busy="true">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-5 w-full" />
        ))}
      </div>
    );
  }
  if (runs.isError) {
    return (
      <ErrorDisplay error={runs.error} onRetry={() => void runs.refetch()} />
    );
  }
  const list = runs.data?.runs ?? [];
  if (list.length === 0) {
    return (
      <SettingsEmptyState
        icon={<History />}
        title={t("workspaceRules:history.empty")}
      />
    );
  }
  return (
    <ul
      className="divide-y rounded-md border border-border bg-card"
      aria-label={t("workspaceRules:history.title")}
    >
      {list.map((run) => (
        <RunRow
          key={run.id}
          run={run}
          workspaceId={workspaceId}
          ruleEnabled={enabled.has(run.ruleId)}
        />
      ))}
    </ul>
  );
}

export default WorkspaceRuleRuns;
