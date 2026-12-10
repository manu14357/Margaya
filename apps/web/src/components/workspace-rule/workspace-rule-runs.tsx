import { Link } from "@tanstack/react-router";
import { CircleAlert, CircleCheck, CircleSlash, History } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SettingsEmptyState } from "@/components/settings-layout";
import { ErrorDisplay } from "@/components/ui/error-display";
import { Skeleton } from "@/components/ui/skeleton";
import type { WorkspaceRuleRun } from "@/fetchers/workspace-rule/workspace-rules";
import { useWorkspaceRuleRuns } from "@/hooks/queries/workspace-rule/use-workspace-rules";
import { formatRelativeTime } from "@/lib/format";
import { ACTION_LABEL_KEYS, type ActionType } from "./rule-model";

// The latest runs: rule, record, outcome, and why a run was skipped. The
// outcome is an icon plus a word, never colour alone.

const OUTCOME_ICON = {
  success: CircleCheck,
  partial: CircleAlert,
  failed: CircleAlert,
  skipped: CircleSlash,
} as const;

const OUTCOME_TONE = {
  success: "text-muted-foreground",
  partial: "text-warning-foreground",
  failed: "text-destructive-foreground",
  skipped: "text-muted-foreground",
} as const;

const OUTCOME_KEYS = {
  success: "workspaceRules:outcomes.success",
  partial: "workspaceRules:outcomes.partial",
  failed: "workspaceRules:outcomes.failed",
  skipped: "workspaceRules:outcomes.skipped",
} as const;

const ERROR_KEYS: Record<string, string> = {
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
};

function actionLabelKey(type: string): string | null {
  return type in ACTION_LABEL_KEYS
    ? ACTION_LABEL_KEYS[type as ActionType]
    : null;
}

function RunRow({
  run,
  workspaceId,
}: {
  run: WorkspaceRuleRun;
  workspaceId: string;
}) {
  const { t, i18n } = useTranslation();
  const Icon = OUTCOME_ICON[run.outcome];
  const failed = run.actions.filter((action) => action.status === "failed");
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
    </li>
  );
}

export function WorkspaceRuleRuns({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const runs = useWorkspaceRuleRuns(workspaceId);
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
        <RunRow key={run.id} run={run} workspaceId={workspaceId} />
      ))}
    </ul>
  );
}

export default WorkspaceRuleRuns;
