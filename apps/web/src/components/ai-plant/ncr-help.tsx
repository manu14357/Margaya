import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Plus, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { errorText } from "@/components/maintenance/maintenance-common";
import { useQualityLabels } from "@/components/quality/quality-labels";
import {
  IssueStatusChip,
  MetaLine,
  QualitySection,
  SectionEmpty,
  SectionList,
  SeverityMark,
} from "@/components/quality/quality-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  findSimilarCases,
  type Investigation,
  investigateIssue,
  type SimilarCases,
} from "@/fetchers/ai/plant";
import type { IssueDetail } from "@/fetchers/quality/quality";
import {
  useAddAction,
  useRemoveAction,
} from "@/hooks/mutations/quality/use-quality-mutations";
import { useDeleteTask } from "@/hooks/mutations/task/use-delete-task";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { AskButton, AskProblem, Basis, Unsure, Working } from "./plant-ui";
import { ReportDraftButton } from "./report-draft";

type Case = SimilarCases["cases"][number];
type ProposedAction = Investigation["actions"][number];

/**
 * Help with one NCR: earlier cases like it, questions to find the cause,
 * actions to take over one by one, and an 8D report to complete. Three quiet
 * buttons until one is pressed; gone while AI is off here.
 */
export function NcrHelp({
  workspaceId,
  issue,
  canEdit,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const locale = useAiLocale();
  const { available } = useAiAvailability(issue.projectId, "quality");
  const similar = useMutation({
    networkMode: "always",
    mutationFn: () => findSimilarCases(issue.id),
  });
  const investigation = useMutation({
    networkMode: "always",
    mutationFn: () => investigateIssue(issue.id, locale),
  });
  if (!available) return null;
  const button = { app: "quality", projectId: issue.projectId } as const;
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2 pointer-coarse:gap-3">
        <AskButton
          {...button}
          label={t("ai:plant.ncr.similar")}
          onClick={() => similar.mutate()}
        />
        <AskButton
          {...button}
          label={t("ai:plant.ncr.investigate")}
          onClick={() => investigation.mutate()}
        />
        <ReportDraftButton workspaceId={workspaceId} issue={issue} />
      </div>
      {!similar.isIdle && (
        <Answer
          id="ncr-similar"
          title={t("ai:plant.ncr.similarTitle")}
          busy={similar.isPending ? t("ai:plant.ncr.searching") : null}
          error={similar.error}
          onClose={similar.reset}
        >
          {similar.data?.cases.length === 0 ? (
            <SectionEmpty>{t("ai:plant.ncr.noSimilar")}</SectionEmpty>
          ) : (
            <SectionList>
              {similar.data?.cases.map((entry) => (
                <SimilarCase
                  key={entry.id}
                  workspaceId={workspaceId}
                  entry={entry}
                />
              ))}
            </SectionList>
          )}
        </Answer>
      )}
      {!investigation.isIdle && (
        <Answer
          id="ncr-investigate"
          title={t("ai:plant.ncr.investigateTitle")}
          busy={investigation.isPending ? t("ai:plant.reading") : null}
          error={investigation.error}
          onClose={investigation.reset}
        >
          {investigation.data && (
            <Suggestions
              workspaceId={workspaceId}
              issue={issue}
              canEdit={canEdit}
              result={investigation.data}
            />
          )}
        </Answer>
      )}
    </div>
  );
}

function Answer({
  id,
  title,
  busy,
  error,
  onClose,
  children,
}: {
  id: string;
  title: string;
  busy: string | null;
  error: unknown;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <QualitySection
      id={id}
      title={title}
      actions={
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
      }
    >
      <div aria-live="polite" className="min-w-0">
        {busy ? (
          <Working label={busy} />
        ) : error ? (
          <AskProblem error={error} />
        ) : (
          children
        )}
      </div>
    </QualitySection>
  );
}

function SimilarCase({
  workspaceId,
  entry,
}: {
  workspaceId: string;
  entry: Case;
}) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const reasons: Record<Case["reasons"][number], string> = {
    item: t("ai:plant.ncr.sameItem"),
    supplier: t("ai:plant.ncr.sameSupplier"),
    type: t("ai:plant.ncr.sameType"),
    text: t("ai:plant.ncr.sameWords"),
  };
  return (
    <li className="flex min-w-0 flex-col gap-1 px-3 py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-mono text-muted-foreground text-xs">
          {entry.number}
        </span>
        <Link
          to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
          params={{ workspaceId, issueId: entry.id }}
          className="min-w-0 break-words rounded-sm font-medium text-[13px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {entry.title}
        </Link>
        <SeverityMark severity={entry.severity} />
        <IssueStatusChip closed={entry.closed} />
      </div>
      <MetaLine
        parts={[
          formatDateMedium(entry.createdAt, i18n.language),
          ...entry.reasons.map((reason) => reasons[reason]),
        ]}
      />
      {entry.actions.length > 0 && (
        <ul className="space-y-0.5 text-muted-foreground text-xs">
          {entry.actions.map((action) => (
            <li
              key={`${action.kind}-${action.title}`}
              className="flex min-w-0 items-start gap-1.5"
            >
              {action.done ? (
                <Check
                  aria-label={t("ai:plant.ncr.done")}
                  className="mt-0.5 size-3 shrink-0"
                />
              ) : (
                <span aria-hidden className="size-3 shrink-0" />
              )}
              <span className="min-w-0 break-words">
                {labels.actionKind[action.kind]}: {action.title}
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Suggestions({
  workspaceId,
  issue,
  canEdit,
  result: { questions, actions },
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
  result: Investigation;
}) {
  const { t } = useTranslation();
  if (questions.length + actions.length === 0) {
    return <SectionEmpty>{t("ai:plant.ncr.noIdeas")}</SectionEmpty>;
  }
  return (
    <div className="space-y-3">
      {questions.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="font-medium text-muted-foreground text-xs">
            {t("ai:plant.ncr.questions")}
          </h3>
          <ul className="list-disc space-y-1.5 ps-4 text-sm marker:text-muted-foreground">
            {questions.map((question) => (
              <li key={question.text}>
                <span className="break-words">{question.text}</span>
                <Basis ids={question.basis} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {actions.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="font-medium text-muted-foreground text-xs">
            {t("ai:plant.ncr.actions")}
          </h3>
          <SectionList>
            {actions.map((action) => (
              <ActionProposal
                key={`${action.kind}-${action.title}`}
                workspaceId={workspaceId}
                issue={issue}
                canEdit={canEdit}
                action={action}
              />
            ))}
          </SectionList>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        {t("ai:writing.preview.note")}
      </p>
    </div>
  );
}

function ActionProposal({
  workspaceId,
  issue,
  canEdit,
  action,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
  action: ProposedAction;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const { canInProject } = useWorkspacePermission();
  const add = useAddAction(workspaceId, issue.id);
  const remove = useRemoveAction(workspaceId, issue.id);
  const deleteTask = useDeleteTask();
  const [added, setAdded] = useState(false);
  // The same rule as the "Add action" button above it.
  const mayAdd =
    canEdit && !issue.closedAt && canInProject(issue.projectId, "createTasks");
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("ai:plant.saveFailed")));

  const undo = async (taskId: string) => {
    try {
      await remove.mutateAsync(taskId);
      // Taking the action off keeps its task; this one was made by the press.
      if (canInProject(issue.projectId, "deleteTasks")) {
        await deleteTask.mutateAsync(taskId);
      }
      setAdded(false);
      toast.success(t("ai:plant.undone"));
    } catch (caught) {
      failed(caught);
    }
  };
  const accept = async () => {
    const before = new Set(issue.actions.map(({ taskId }) => taskId));
    try {
      const saved = await add.mutateAsync({
        kind: action.kind,
        title: action.title,
      });
      setAdded(true);
      const made = saved.actions.find(({ taskId }) => !before.has(taskId));
      toast.success(
        t("ai:plant.ncr.actionAdded"),
        made && {
          action: {
            label: t("ai:plant.undo"),
            onClick: () => void undo(made.taskId),
          },
        },
      );
    } catch (caught) {
      failed(caught);
    }
  };

  return (
    <li className="flex min-w-0 flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge variant="outline">{labels.actionKind[action.kind]}</Badge>
          <Unsure confidence={action.confidence} />
        </div>
        <p className="break-words font-medium text-[13px]">{action.title}</p>
        {action.why && (
          <p className="break-words text-muted-foreground text-sm">
            {action.why}
          </p>
        )}
        <Basis ids={action.basis} />
      </div>
      {mayAdd && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="w-fit shrink-0"
          aria-label={t("ai:plant.ncr.addNamed", { title: action.title })}
          disabled={added}
          loading={add.isPending}
          onClick={() => void accept()}
        >
          {added ? <Check aria-hidden /> : <Plus aria-hidden />}
          {added ? t("ai:plant.addedShort") : t("ai:plant.add")}
        </Button>
      )}
    </li>
  );
}
