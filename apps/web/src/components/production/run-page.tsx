import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import {
  EmptyState,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordHeader,
  RecordLayout,
  RecordSection,
  RecordSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  InstructionRun,
  InstructionRunStep,
} from "@/fetchers/production/instructions";
import { useInstructionRun } from "@/hooks/queries/production/use-instructions";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { AnswerLine } from "./instruction-answer";
import { InstructionPlayer } from "./instruction-player";
import { StepMedia, useMediaPreview } from "./instruction-ui";
import { RunStatusBadge } from "./instruction-use-lists";

type RunPageProps = {
  workspaceId: string;
  runId: string;
  search: ModuleSearch;
};

const OPERATION =
  "/dashboard/workspace/$workspaceId/production/floor/operations/$operationId";
const TASK =
  "/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId";

/** One time through an instruction: the player, or its answers when done. */
export function RunPage(props: RunPageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="production">
      <RunDetail {...props} />
    </AppGate>
  );
}

function RunDetail({ workspaceId, runId }: RunPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const query = useInstructionRun(workspaceId, runId);
  const run = query.data;

  const leave = ({ operation, task }: InstructionRun) =>
    void (operation
      ? navigate({
          to: OPERATION,
          params: { workspaceId, operationId: operation.id },
          replace: true,
        })
      : navigate({
          to: TASK,
          params: { workspaceId, projectId: task.projectId, taskId: task.id },
          replace: true,
        }));

  if (run?.finishedAt) return <RunResult workspaceId={workspaceId} run={run} />;
  const missing =
    query.error instanceof HttpError && query.error.status === 404;
  return (
    <WorkspaceLayout title={t("production:title")}>
      <PageTitle
        title={
          run?.instruction.name ?? t("production:instructions.player.title")
        }
      />
      {run ? (
        <InstructionPlayer
          // Another run never inherits a half-typed answer.
          key={run.id}
          workspaceId={workspaceId}
          run={run}
          onClose={() => leave(run)}
        />
      ) : missing ? (
        <EmptyState
          title={t("production:instructions.player.missingTitle")}
          description={t("production:instructions.player.missingDescription")}
        />
      ) : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : (
        <RecordSkeleton />
      )}
    </WorkspaceLayout>
  );
}

const LINK = "min-w-0 truncate underline-offset-2 hover:underline";

/** A finished run: every step with who answered what. */
function RunResult({
  workspaceId,
  run,
}: {
  workspaceId: string;
  run: InstructionRun;
}) {
  const { t, i18n } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const { operation, task, instruction, steps } = run;
  const taskParams = {
    workspaceId,
    projectId: task.projectId,
    taskId: task.id,
  };
  const when = (by: string | null, at: string | null) =>
    [by, at && formatDateTime(at, i18n.language)].filter(Boolean).join(" · ");
  const version = t("production:instructions.versionShort", {
    version: run.version,
  });
  const back = operation ? (
    <TopBarBack
      label={t("production:instructions.run.openOperation")}
      link={
        <Link
          to={OPERATION}
          params={{ workspaceId, operationId: operation.id }}
        />
      }
    />
  ) : (
    <TopBarBack
      label={t("production:instructions.run.openTask")}
      link={<Link to={TASK} params={taskParams} />}
    />
  );
  return (
    <WorkspaceLayout title={t("production:title")} back={back}>
      <PageTitle title={instruction.name} />
      <RecordLayout
        header={
          <RecordHeader
            eyebrow={
              <>
                <span className="font-mono text-muted-foreground text-sm">
                  {instruction.number}
                </span>
                <RunStatusBadge run={run} />
              </>
            }
            title={instruction.name}
          />
        }
        aside={
          <PropertyPanel title={t("production:instructions.properties.title")}>
            <PropertyRow label={t("production:instructions.fields.version")}>
              {onDevice ? (
                // A shared device has the floor pages only.
                version
              ) : (
                <Link
                  to="/dashboard/workspace/$workspaceId/production/instructions/$instructionId"
                  params={{ workspaceId, instructionId: instruction.id }}
                  className={LINK}
                >
                  {version}
                </Link>
              )}
            </PropertyRow>
            {operation && (
              <PropertyRow label={t("production:instructions.run.operation")}>
                <Link
                  to={OPERATION}
                  params={{ workspaceId, operationId: operation.id }}
                  className={LINK}
                >
                  {operation.workOrder.number} · {operation.name}
                </Link>
              </PropertyRow>
            )}
            <PropertyRow label={t("production:instructions.run.task")}>
              <Link to={TASK} params={taskParams} className={LINK}>
                {task.key} · {task.title}
              </Link>
            </PropertyRow>
            {run.lot && (
              <PropertyRow label={t("production:instructions.run.lot")}>
                {run.lot.number}
              </PropertyRow>
            )}
            <PropertyRow label={t("production:instructions.run.started")}>
              {when(run.startedBy, run.startedAt)}
            </PropertyRow>
            <PropertyRow label={t("production:instructions.run.finished")}>
              {when(run.finishedBy, run.finishedAt)}
            </PropertyRow>
            {run.overrideReason && (
              <PropertyRow
                label={t("production:instructions.run.overrideReason")}
              >
                <span className="whitespace-pre-line">
                  {run.overrideReason}
                </span>
              </PropertyRow>
            )}
          </PropertyPanel>
        }
      >
        <RecordSection
          id="run-answers"
          title={t("production:instructions.run.resultTitle")}
        >
          <ol className="flex flex-col gap-3">
            {steps.map((step, index) => (
              <ResultStep key={step.id} step={step} number={index + 1} />
            ))}
          </ol>
        </RecordSection>
      </RecordLayout>
    </WorkspaceLayout>
  );
}

function ResultStep({
  step,
  number,
}: {
  step: InstructionRunStep;
  number: number;
}) {
  const photo = step.record?.photo;
  const media = photo
    ? [{ kind: "image" as const, caption: null, file: photo }]
    : [];
  const preview = useMediaPreview(media);
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <p className="break-words font-medium text-sm">
        <span className="me-2 text-muted-foreground tabular-nums">
          {number}.
        </span>
        {step.title}
      </p>
      {step.checkLabel && (
        <p className="break-words text-muted-foreground text-sm">
          {step.checkLabel}
        </p>
      )}
      {media.map((entry) => (
        <StepMedia
          key={entry.file.id}
          media={entry}
          title={step.title}
          onOpen={() => preview.open(entry.file.id)}
          className="h-40 w-56 max-w-full border border-border bg-muted/40"
        />
      ))}
      <AnswerLine step={step} showValue />
      {preview.dialog}
    </li>
  );
}
