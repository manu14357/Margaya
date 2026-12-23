import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ClipboardCheck,
  ExternalLink,
  ListTodo,
  Pencil,
  Trash2,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AssetSelect } from "@/components/asset-register/asset-select";
import ProjectLayout from "@/components/common/project-layout";
import PageTitle from "@/components/page-title";
import ProjectFeatureGate from "@/components/project/project-feature-gate";
import { InspectionGauge } from "@/components/quality/inspection-gauge";
import { InspectionNcr } from "@/components/quality/inspection-ncr";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  AnswerInput,
  InspectionAmendment,
  InspectionAnswer,
  InspectionItem,
  InspectionRun,
} from "@/fetchers/inspection/inspection";
import {
  isQueuedRun,
  useAmendInspection,
  useAnswerInspectionItem,
  useCompleteInspection,
  useCreateInspectionFollowUp,
  useDeleteInspection,
  useStartInspection,
} from "@/hooks/mutations/inspection/use-inspection-mutations";
import { inspectionKeys } from "@/hooks/queries/inspection/inspection-query-keys";
import { useInspection } from "@/hooks/queries/inspection/use-inspections";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { uploadOrQueueAttachment } from "@/lib/offline-tasks/attachments";
import { OfflineStorageFullError } from "@/lib/offline-tasks/runtime";
import { toast } from "@/lib/toast";
import { InspectionResultBadge, inspectionError } from "./inspection-badges";
import InspectionItemCard, { formatMeasured } from "./inspection-item-card";
import {
  AmendDialog,
  FollowUpDialog,
  SignOffDialog,
} from "./inspection-run-dialogs";

type ScreenProps = { workspaceId: string; projectId: string; runId: string };

/** One answer's values as short text, for the amendment history. */
function useAnswerText() {
  const { t } = useTranslation();
  return (item: InspectionItem | undefined, values: AnswerValues) => {
    if (values.result) return t(`inspections:result.${values.result}`);
    if (values.numberValue !== null) {
      return `${formatMeasured(values.numberValue)}${item?.unit ? ` ${item.unit}` : ""}`;
    }
    if (values.textValue) return values.textValue;
    if (values.photoIds.length > 0) {
      return t("inspections:run.photoCount", {
        count: values.photoIds.length,
      });
    }
    return t("inspections:run.notAnswered");
  };
}

type AnswerValues = InspectionAmendment["before"];

function RunHeader({
  run,
  workspaceId,
  projectId,
}: {
  run: InspectionRun;
  workspaceId: string;
  projectId: string;
}) {
  const { t } = useTranslation();
  return (
    <header className="space-y-3">
      <Link
        to="/dashboard/workspace/$workspaceId/project/$projectId/inspections"
        params={{ workspaceId, projectId }}
        className="inline-flex min-h-11 items-center gap-1.5 text-muted-foreground text-sm hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" />
        {t("inspections:list.title")}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <h1 className="font-semibold text-xl">{run.checklistName}</h1>
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
            params={{
              workspaceId,
              projectId: run.task.projectId,
              taskId: run.task.id,
            }}
            className="inline-flex items-center gap-1.5 text-muted-foreground text-sm hover:text-foreground"
          >
            <ListTodo aria-hidden className="size-4" />
            <span className="truncate">
              {run.task.key} {run.task.title}
            </span>
          </Link>
        </div>
        <InspectionResultBadge run={run} />
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-sm">
        {run.performer && (
          <div className="flex gap-1">
            <dt>{t("inspections:run.performer")}</dt>
            <dd className="text-foreground">{run.performer.name}</dd>
          </div>
        )}
        {run.startedAt && (
          <div className="flex gap-1">
            <dt>{t("inspections:run.started")}</dt>
            <dd className="text-foreground">{formatDateTime(run.startedAt)}</dd>
          </div>
        )}
        {run.completedAt && (
          <div className="flex gap-1">
            <dt>{t("inspections:run.finished")}</dt>
            <dd className="text-foreground">
              {formatDateTime(run.completedAt)}
            </dd>
          </div>
        )}
        {run.asset && (
          <div className="flex gap-1">
            <dt>{t("assets:inspection.asset")}</dt>
            <dd>
              <Link
                to="/dashboard/workspace/$workspaceId/assets/$assetId"
                params={{ workspaceId, assetId: run.asset.id }}
                className="text-foreground underline-offset-2 hover:underline"
              >
                {run.asset.code} · {run.asset.name}
              </Link>
            </dd>
          </div>
        )}
        {run.location && (
          <div className="flex gap-1">
            <dt>{t("inspections:run.location")}</dt>
            <dd className="text-foreground">{run.location}</dd>
          </div>
        )}
        {run.version !== null && (
          <div className="flex gap-1">
            <dt>{t("inspections:run.version")}</dt>
            <dd className="text-foreground">{run.version}</dd>
          </div>
        )}
      </dl>
    </header>
  );
}

function StartPanel({
  run,
  workspaceId,
}: {
  run: InspectionRun;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const assetSelectId = useId();
  const [location, setLocation] = useState(run.location ?? "");
  const [assetId, setAssetId] = useState<string | null>(run.asset?.id ?? null);
  const { canReadAssets, canUpdateAssets } = useWorkspacePermission();
  // Picking a run's asset needs asset:update; without it the run keeps its own.
  const canPickAsset = canReadAssets() && canUpdateAssets();
  const start = useStartInspection(run.id);
  const { canUpdateTasks } = useWorkspacePermission();
  if (!canUpdateTasks()) {
    return (
      <p className="rounded-xl border border-dashed p-4 text-muted-foreground text-sm">
        {t("inspections:run.notStarted")}
      </p>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4">
      <p className="text-sm">{t("inspections:run.startHint")}</p>
      <div className="space-y-1">
        <label htmlFor={id} className="text-muted-foreground text-sm">
          {t("inspections:run.locationOptional")}
        </label>
        <Input
          id={id}
          className="h-11"
          value={location}
          maxLength={200}
          onChange={(event) => setLocation(event.target.value)}
        />
      </div>
      {canPickAsset && (
        <div className="space-y-1">
          <label
            htmlFor={assetSelectId}
            className="text-muted-foreground text-sm"
          >
            {t("assets:inspection.assetOptional")}
          </label>
          <AssetSelect
            id={assetSelectId}
            workspaceId={workspaceId}
            projectId={run.projectId}
            value={assetId}
            onChange={setAssetId}
            className="h-11"
          />
        </div>
      )}
      <Button
        className="min-h-12 w-full text-base"
        loading={start.isPending}
        onClick={() =>
          start.mutate(
            {
              location: location.trim() || null,
              ...(canPickAsset ? { assetId } : {}),
            },
            {
              onError: (error) =>
                toast.error(
                  inspectionError(error, t("inspections:run.startError")),
                ),
            },
          )
        }
      >
        <ClipboardCheck aria-hidden className="size-5" />
        {t("inspections:run.start")}
      </Button>
    </div>
  );
}

function SignOffSummary({ run }: { run: InspectionRun }) {
  const { t } = useTranslation();
  if (!run.signOff) return null;
  return (
    <section
      aria-label={t("inspections:signOff.title")}
      className="space-y-1 rounded-xl border bg-card p-4 text-sm"
    >
      <p className="font-medium">
        {t("inspections:signOff.signedBy", {
          name: run.signOff.by?.name ?? t("inspections:run.deletedUser"),
          date: formatDateTime(run.signOff.at),
        })}
      </p>
      <blockquote className="border-l-2 pl-3 text-muted-foreground">
        {run.signOff.statement}
      </blockquote>
    </section>
  );
}

function AmendmentHistory({
  run,
  items,
}: {
  run: InspectionRun;
  items: Map<string, InspectionItem>;
}) {
  const { t } = useTranslation();
  const answerText = useAnswerText();
  if (run.amendments.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="font-semibold text-base">
        {t("inspections:amend.historyTitle")}
      </h2>
      <ol className="space-y-2">
        {run.amendments.map((amendment) => {
          const item = items.get(amendment.itemId);
          return (
            <li
              key={amendment.id}
              className="space-y-1 rounded-lg border p-3 text-sm"
            >
              <p className="font-medium">
                {item?.label ?? t("inspections:amend.removedItem")}
              </p>
              <p>
                {t("inspections:amend.change", {
                  before: answerText(item, amendment.before),
                  after: answerText(item, amendment.after),
                })}
              </p>
              {amendment.outcomeBefore !== amendment.outcomeAfter &&
                amendment.outcomeAfter && (
                  <p>
                    {t("inspections:amend.outcomeChange", {
                      outcome: t(
                        `inspections:outcome.${amendment.outcomeAfter}`,
                      ),
                    })}
                  </p>
                )}
              <p className="text-muted-foreground">
                {t("inspections:amend.byLine", {
                  name:
                    amendment.user?.name ?? t("inspections:run.deletedUser"),
                  date: formatDateTime(amendment.createdAt),
                  reason: amendment.reason,
                })}
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function FollowUpLink({
  answer,
  workspaceId,
}: {
  answer: InspectionAnswer;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  if (answer.followUpTask) {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
        params={{
          workspaceId,
          projectId: answer.followUpTask.projectId,
          taskId: answer.followUpTask.id,
        }}
        className="inline-flex min-h-11 items-center gap-1.5 text-sm underline-offset-2 hover:underline"
      >
        <ExternalLink aria-hidden className="size-4" />
        {t("inspections:followUp.link", { key: answer.followUpTask.key })}
      </Link>
    );
  }
  if (answer.followUpHidden) {
    return (
      <p className="text-muted-foreground text-sm">
        {t("inspections:followUp.hidden")}
      </p>
    );
  }
  return null;
}

function RunBody({ workspaceId, projectId, runId }: ScreenProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: run, isPending, isError, error } = useInspection(runId);
  const { canCreateTasks } = useWorkspacePermission();
  const answer = useAnswerInspectionItem(runId);
  const complete = useCompleteInspection(runId);
  const amend = useAmendInspection(runId);
  const followUp = useCreateInspectionFollowUp(runId);
  const remove = useDeleteInspection();
  const [signing, setSigning] = useState(false);
  const [amending, setAmending] = useState<InspectionItem | null>(null);
  const [followingUp, setFollowingUp] = useState<InspectionItem | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const items = useMemo(
    () =>
      new Map(
        (run?.sections ?? []).flatMap((section) =>
          section.items.map((item) => [item.id, item] as const),
        ),
      ),
    [run?.sections],
  );

  if (isPending) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (isError || !run) {
    return (
      <div className="rounded-xl border border-dashed px-4 py-10 text-center">
        <p className="font-medium text-sm">
          {error instanceof HttpError && error.status === 404
            ? t("inspections:run.notFound")
            : t("inspections:run.loadError")}
        </p>
      </div>
    );
  }

  const answers = new Map(run.answers.map((entry) => [entry.itemId, entry]));
  const blockers = new Map(
    run.blockers.map((blocker) => [blocker.itemId, blocker.reason]),
  );
  const editable = run.status === "in_progress" && run.canAnswer;
  const percent =
    run.progress.total === 0
      ? 0
      : Math.round((100 * run.progress.answered) / run.progress.total);
  const failedCount = run.answers.filter(
    (entry) => entry.state === "fail",
  ).length;
  const canFollowUp =
    run.status !== "pending" && run.followUpMode !== "off" && canCreateTasks();

  const onAnswer = (item: InspectionItem) => (input: AnswerInput) =>
    answer.mutate(
      { itemId: item.id, ...input },
      {
        onError: (failure) =>
          toast.error(
            inspectionError(failure, t("inspections:run.answerError")),
          ),
      },
    );

  const onPhoto = (item: InspectionItem) => async (file: File) => {
    try {
      // Offline, the photo waits on this device with the answer.
      const attachment = await uploadOrQueueAttachment({
        taskId: run.taskId,
        projectId: run.projectId,
        file,
      });
      if (attachment.queued) toast.success(t("offline:queued.photo"));
      else {
        queryClient.invalidateQueries({
          queryKey: ["task-attachments", run.taskId],
        });
      }
      const latest = queryClient
        .getQueryData<InspectionRun>(inspectionKeys.run(run.id))
        ?.answers.find((entry) => entry.itemId === item.id);
      await answer.mutateAsync({
        itemId: item.id,
        photoIds: [...(latest?.photoIds ?? []), attachment.id],
      });
    } catch (failure) {
      if (failure instanceof OfflineStorageFullError) {
        toast.error(t("offline:queued.storageFull"));
        return;
      }
      toast.error(inspectionError(failure, t("inspections:run.photoError")));
    }
  };

  const finish = () => {
    const first = run.blockers[0];
    if (first) {
      toast.error(
        t("inspections:run.blockersToast", { count: run.blockers.length }),
      );
      const element = document.querySelector<HTMLElement>(
        `[data-item-id="${CSS.escape(first.itemId)}"]`,
      );
      element?.scrollIntoView?.({ behavior: "smooth", block: "center" });
      element?.querySelector<HTMLElement>("button, input, textarea")?.focus({
        preventScroll: true,
      });
      return;
    }
    setSigning(true);
  };

  return (
    <div className="space-y-4 pb-28">
      <RunHeader run={run} workspaceId={workspaceId} projectId={projectId} />

      {run.status === "pending" && (
        <StartPanel run={run} workspaceId={workspaceId} />
      )}

      {run.status === "in_progress" && !run.canAnswer && (
        <p className="rounded-xl border border-dashed p-4 text-muted-foreground text-sm">
          {t("inspections:run.someoneElse", {
            name: run.performer?.name ?? t("inspections:run.deletedUser"),
          })}
        </p>
      )}

      {run.status === "in_progress" && (
        <div className="sticky top-0 z-10 space-y-1 bg-background/95 py-2 backdrop-blur">
          <div className="flex justify-between text-sm">
            <span>{t("inspections:run.progressLabel")}</span>
            <span className="tabular-nums">
              {t("inspections:run.progress", {
                answered: run.progress.answered,
                total: run.progress.total,
              })}
            </span>
          </div>
          <Progress
            value={percent}
            aria-label={t("inspections:run.progressLabel")}
          />
        </div>
      )}

      {run.status === "completed" && <SignOffSummary run={run} />}
      <InspectionNcr workspaceId={workspaceId} run={run} />

      {run.sections.map((section) => (
        <section key={section.id} className="space-y-3">
          {(run.sections.length > 1 || section.title) && (
            <h2 className="font-semibold text-base">{section.title}</h2>
          )}
          <ul className="space-y-3">
            {section.items.map((item) => {
              const itemAnswer = answers.get(item.id);
              const failed = itemAnswer?.state === "fail";
              const showFollowUpButton =
                canFollowUp &&
                failed &&
                !itemAnswer?.followUpTask &&
                !itemAnswer?.followUpHidden;
              return (
                <InspectionItemCard
                  key={item.id}
                  item={item}
                  answer={itemAnswer}
                  editable={editable}
                  blocker={editable ? blockers.get(item.id) : undefined}
                  onAnswer={onAnswer(item)}
                  onPhoto={onPhoto(item)}
                  gauge={
                    item.kind === "number" && (
                      <InspectionGauge
                        workspaceId={workspaceId}
                        answer={itemAnswer}
                        editable={editable}
                        onPick={(input) =>
                          answer.mutateAsync({ itemId: item.id, ...input })
                        }
                      />
                    )
                  }
                  actions={
                    run.status === "pending" ? null : (
                      <div className="flex flex-wrap items-center gap-2">
                        {itemAnswer && (
                          <FollowUpLink
                            answer={itemAnswer}
                            workspaceId={workspaceId}
                          />
                        )}
                        {showFollowUpButton && (
                          <Button
                            variant="outline"
                            className="min-h-11 gap-1.5"
                            onClick={() => setFollowingUp(item)}
                          >
                            <ListTodo aria-hidden className="size-4" />
                            {t("inspections:followUp.open")}
                          </Button>
                        )}
                        {run.status === "completed" && run.canAmend && (
                          <Button
                            variant="ghost"
                            className="min-h-11 gap-1.5"
                            onClick={() => setAmending(item)}
                          >
                            <Pencil aria-hidden className="size-4" />
                            {t("inspections:amend.open")}
                          </Button>
                        )}
                      </div>
                    )
                  }
                />
              );
            })}
          </ul>
        </section>
      ))}

      {run.status === "completed" && (
        <AmendmentHistory run={run} items={items} />
      )}

      {run.canDelete && run.status !== "completed" && (
        <Button
          variant="ghost"
          className="min-h-11 gap-1.5 text-destructive"
          onClick={() => setDiscarding(true)}
        >
          <Trash2 aria-hidden className="size-4" />
          {t("inspections:run.discard")}
        </Button>
      )}

      {editable && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 p-3 backdrop-blur">
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <p className="flex-1 text-muted-foreground text-sm">
              {run.blockers.length > 0
                ? t("inspections:run.blockersLeft", {
                    count: run.blockers.length,
                  })
                : t("inspections:run.readyToFinish")}
            </p>
            <Button className="min-h-12 px-5 text-base" onClick={finish}>
              {t("inspections:run.finish")}
            </Button>
          </div>
        </div>
      )}

      <SignOffDialog
        open={signing}
        onOpenChange={setSigning}
        failedCount={failedCount}
        pending={complete.isPending}
        onConfirm={(statement) =>
          complete.mutate(statement, {
            onSuccess: (done) => {
              setSigning(false);
              if (isQueuedRun(done)) {
                toast.success(t("offline:queued.inspectionComplete"));
                return;
              }
              toast.success(
                done.outcome === "fail"
                  ? t("inspections:run.completedFail")
                  : t("inspections:run.completedPass"),
              );
            },
            onError: (failure) =>
              toast.error(
                inspectionError(failure, t("inspections:run.completeError")),
              ),
          })
        }
      />

      <AmendDialog
        item={amending}
        answer={amending ? answers.get(amending.id) : undefined}
        pending={amend.isPending}
        onOpenChange={(open) => {
          if (!open) setAmending(null);
        }}
        onConfirm={(input) =>
          amend.mutate(input, {
            onSuccess: () => {
              setAmending(null);
              toast.success(t("inspections:amend.saved"));
            },
            onError: (failure) =>
              toast.error(
                inspectionError(failure, t("inspections:amend.error")),
              ),
          })
        }
      />

      <FollowUpDialog
        workspaceId={workspaceId}
        item={followingUp}
        pending={followUp.isPending}
        onOpenChange={(open) => {
          if (!open) setFollowingUp(null);
        }}
        onConfirm={(targetProjectId) => {
          if (!followingUp) return;
          followUp.mutate(
            { itemId: followingUp.id, projectId: targetProjectId },
            {
              onSuccess: (created) => {
                setFollowingUp(null);
                toast.success(
                  t("inspections:followUp.created", { key: created.task.key }),
                );
              },
              onError: (failure) =>
                toast.error(
                  inspectionError(failure, t("inspections:followUp.error")),
                ),
            },
          );
        }}
      />

      <AlertDialog open={discarding} onOpenChange={setDiscarding}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("inspections:run.discardTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("inspections:run.discardDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDiscarding(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(run.id, {
                  onSuccess: () => {
                    setDiscarding(false);
                    navigate({
                      to: "/dashboard/workspace/$workspaceId/project/$projectId/inspections",
                      params: { workspaceId, projectId },
                    });
                  },
                  onError: (failure) =>
                    toast.error(
                      inspectionError(
                        failure,
                        t("inspections:run.discardError"),
                      ),
                    ),
                })
              }
            >
              {t("inspections:run.discard")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * One inspection, built for a phone on the floor: one tap per pass or fail,
 * a progress bar, the camera for failed items, and a sign-off at the end.
 * Completed runs are read-only; corrections go through amendments.
 */
export default function InspectionRunScreen(props: ScreenProps) {
  const { t } = useTranslation();
  const { data: run } = useInspection(props.runId);
  return (
    <ProjectLayout
      projectId={props.projectId}
      workspaceId={props.workspaceId}
      activeSection="inspections"
    >
      <PageTitle
        title={run?.checklistName ?? t("inspections:list.title")}
        hideAppName
      />
      <ProjectFeatureGate
        projectId={props.projectId}
        workspaceId={props.workspaceId}
        feature="inspections"
      >
        <div className="mx-auto w-full max-w-3xl p-4">
          <RunBody {...props} />
        </div>
      </ProjectFeatureGate>
    </ProjectLayout>
  );
}

export { RunBody as InspectionRunBody };
