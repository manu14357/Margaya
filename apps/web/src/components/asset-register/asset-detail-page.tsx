import { Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, Pencil, QrCode, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import AssetMaintenanceSummary from "@/components/maintenance/asset-maintenance-summary";
import PageTitle from "@/components/page-title";
import { useLabelPrinting } from "@/components/printing/print-label-button";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { AssetHistory } from "@/fetchers/asset-register/asset-register";
import { useDeleteAsset } from "@/hooks/mutations/asset-register/use-asset-mutations";
import {
  useAsset,
  useAssetHistory,
} from "@/hooks/queries/asset-register/use-assets";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { toast } from "@/lib/toast";
import {
  AssetKindIcon,
  AssetStatusBadge,
  useAssetLabels,
} from "./asset-badges";
import { AssetFormDialog } from "./asset-form-dialog";
import { AssetLabelsDialog } from "./asset-labels-dialog";
import { AssetRegisterNote } from "./maintenance-note";

function formatDate(value: string | Date | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  // In the app's language, like the rest of the UI, not the browser's.
  return Number.isNaN(date.getTime()) ? null : formatDateMedium(date);
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h2 className="font-medium text-sm">{title}</h2>
      {children}
    </section>
  );
}

function TaskList({
  workspaceId,
  tasks,
  empty,
}: {
  workspaceId: string;
  tasks: AssetHistory["tasks"];
  empty: string;
}) {
  if (tasks.length === 0) {
    return <p className="text-muted-foreground text-sm">{empty}</p>;
  }
  return (
    <ul className="divide-y divide-border/50 rounded-md border">
      {tasks.map((task) => (
        <li key={task.id}>
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
            params={{ workspaceId, projectId: task.projectId, taskId: task.id }}
            className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="shrink-0 font-mono text-muted-foreground text-xs">
              {task.key}
            </span>
            {/* The minimum width wraps the column and project under the
                title on a phone instead of cutting the title short. */}
            <span className="min-w-48 flex-1 truncate">{task.title}</span>
            <span className="shrink-0 text-muted-foreground text-xs">
              {task.columnName ?? task.status}
              {" · "}
              {task.projectName}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** One asset or location: its fields, where it sits, and what links to it. */
export default function AssetDetailPage({
  workspaceId,
  assetId,
}: {
  workspaceId: string;
  assetId: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useAssetLabels();
  const { canUpdateAssets, canDeleteAssets, isCheckingPermissions } =
    useWorkspacePermission();
  const asset = useAsset(assetId);
  const history = useAssetHistory(assetId);
  const remove = useDeleteAsset();
  const [editing, setEditing] = useState(false);
  const [printing, setPrinting] = useState(false);
  const onDevice = useSharedDeviceMode();
  const [confirming, setConfirming] = useState(false);
  // The designed label for printers, once the workspace has one; the QR
  // sheet stays for everyone.
  const labelPrinting = useLabelPrinting({
    workspaceId,
    kind: "asset",
    recordId: assetId,
    fileName: asset.data?.code,
  });

  const back = (
    <TopBarBack
      label={t("assets:detail.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/assets"
          params={{ workspaceId }}
        />
      }
    />
  );

  if (asset.isPending) {
    return (
      <WorkspaceLayout title={t("assets:title")} back={back}>
        <div className="space-y-3 p-4">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-72" />
          <Skeleton className="h-24 w-full" />
        </div>
      </WorkspaceLayout>
    );
  }
  if (asset.isError || !asset.data) {
    return (
      <WorkspaceLayout title={t("assets:title")} back={back}>
        <p className="p-4 text-muted-foreground text-sm">
          {t("assets:detail.notFound")}
        </p>
      </WorkspaceLayout>
    );
  }

  const item = asset.data;
  const open =
    history.data?.tasks.filter((task) => task.state === "open") ?? [];
  const done =
    history.data?.tasks.filter((task) => task.state === "done") ?? [];
  const canEdit = !isCheckingPermissions && canUpdateAssets();
  const canDelete = !isCheckingPermissions && canDeleteAssets();

  const confirmDelete = () =>
    remove.mutate(item.id, {
      onSuccess: () => {
        toast.success(t("assets:toast.deleted"));
        void navigate({
          to: "/dashboard/workspace/$workspaceId/assets",
          params: { workspaceId },
        });
      },
      onError: () => toast.error(t("assets:toast.deleteError")),
    });

  return (
    <>
      <PageTitle title={`${item.code} · ${item.name}`} />
      <WorkspaceLayout
        title={item.name}
        back={back}
        headerActions={
          <>
            {onDevice ? null : (
              <Button
                variant="ghost"
                size="xs"
                className="gap-1"
                onClick={() => setPrinting(true)}
              >
                <QrCode className="size-3" />
                <span className="max-sm:sr-only">
                  {t("assets:detail.label")}
                </span>
              </Button>
            )}
            {!onDevice && labelPrinting.action && (
              <Button
                variant="ghost"
                size="xs"
                className="gap-1"
                onClick={labelPrinting.action.onSelect}
              >
                <Tag className="size-3" />
                <span className="max-sm:sr-only">
                  {labelPrinting.action.label}
                </span>
              </Button>
            )}
            {canEdit && (
              <Button
                variant="outline"
                size="xs"
                className="gap-1"
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-3" />
                <span className="max-sm:sr-only">
                  {t("assets:detail.edit")}
                </span>
              </Button>
            )}
            {canDelete && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("assets:detail.delete")}
                onClick={() => setConfirming(true)}
              >
                <Trash2 />
              </Button>
            )}
          </>
        }
      >
        <div className="mx-auto w-full max-w-4xl space-y-6 overflow-auto p-4 sm:p-6">
          <header className="space-y-2">
            {item.path.length > 0 && (
              <nav aria-label={t("assets:detail.path")}>
                <ol className="flex flex-wrap items-center gap-1 text-muted-foreground text-xs">
                  {item.path.map((step, index) => (
                    <li key={step.id} className="flex items-center gap-1">
                      {index > 0 && <span aria-hidden>›</span>}
                      <Link
                        to="/dashboard/workspace/$workspaceId/assets/$assetId"
                        params={{ workspaceId, assetId: step.id }}
                        className="hover:text-foreground hover:underline"
                      >
                        {step.name}
                      </Link>
                    </li>
                  ))}
                </ol>
              </nav>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <AssetKindIcon kind={item.kind} className="size-4" />
              <span className="font-mono text-muted-foreground text-sm">
                {item.code}
              </span>
              <h1 className="font-semibold text-lg">{item.name}</h1>
              <span className="text-muted-foreground text-xs">
                {labels.kind[item.kind]}
              </span>
              <AssetStatusBadge status={item.status} always />
            </div>
            {(item.externalRef || item.externalUrl) && (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">
                  {t("assets:detail.externalRef")}
                </span>
                {item.externalUrl ? (
                  <a
                    href={item.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline"
                  >
                    {item.externalRef || item.externalUrl}
                    <ExternalLink aria-hidden className="size-3" />
                  </a>
                ) : (
                  <span>{item.externalRef}</span>
                )}
              </p>
            )}
            <AssetRegisterNote workspaceId={workspaceId} variant="detail" />
          </header>

          <AssetMaintenanceSummary
            workspaceId={workspaceId}
            assetId={assetId}
          />

          {item.properties.length > 0 && (
            <Section title={t("assets:detail.properties")}>
              <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
                {item.properties.map((property) => (
                  <div key={property.key} className="contents">
                    <dt className="text-muted-foreground">{property.key}</dt>
                    <dd className="break-words">{property.value}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}

          {item.notes && (
            <Section title={t("assets:detail.notes")}>
              <p className="whitespace-pre-wrap text-sm">{item.notes}</p>
            </Section>
          )}

          {item.children.length > 0 && (
            <Section title={t("assets:detail.inside")}>
              <ul className="flex flex-wrap gap-2">
                {item.children.map((child) => (
                  <li key={child.id}>
                    <Link
                      to="/dashboard/workspace/$workspaceId/assets/$assetId"
                      params={{ workspaceId, assetId: child.id }}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2 text-sm hover:bg-accent/40"
                    >
                      <AssetKindIcon kind={child.kind} />
                      <span className="font-mono text-muted-foreground text-xs">
                        {child.code}
                      </span>
                      {child.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {history.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : history.isError ? (
            <p className="text-muted-foreground text-sm">
              {t("assets:detail.historyError")}
            </p>
          ) : (
            <>
              <Section
                title={t("assets:detail.openTasks", { count: open.length })}
              >
                <TaskList
                  workspaceId={workspaceId}
                  tasks={open}
                  empty={t("assets:detail.noOpenTasks")}
                />
              </Section>
              <Section title={t("assets:detail.inspections")}>
                {history.data.inspections.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    {t("assets:detail.noInspections")}
                  </p>
                ) : (
                  <ul className="divide-y divide-border/50 rounded-md border">
                    {history.data.inspections.map((run) => (
                      <li key={run.id}>
                        <Link
                          to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                          params={{
                            workspaceId,
                            projectId: run.projectId,
                            taskId: run.taskId,
                          }}
                          className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm hover:bg-accent/40"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {run.checklistName}
                          </span>
                          <span className="text-muted-foreground text-xs">
                            {run.outcome === "pass"
                              ? t("assets:detail.passed")
                              : run.outcome === "fail"
                                ? t("assets:detail.failed")
                                : t("assets:detail.notFinished")}
                            {run.score !== null ? ` · ${run.score}%` : ""}
                            {" · "}
                            {formatDate(run.completedAt ?? run.createdAt)}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              {history.data.requests.length > 0 && (
                <Section title={t("assets:detail.requests")}>
                  <ul className="divide-y divide-border/50 rounded-md border">
                    {history.data.requests.map((request) => (
                      <li
                        key={request.id}
                        className="flex min-h-11 flex-wrap items-center gap-x-3 px-3 py-2 text-sm"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {request.title}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {formatDate(request.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              <Section
                title={t("assets:detail.doneTasks", { count: done.length })}
              >
                <TaskList
                  workspaceId={workspaceId}
                  tasks={done}
                  empty={t("assets:detail.noDoneTasks")}
                />
              </Section>
            </>
          )}
        </div>
      </WorkspaceLayout>

      <AssetFormDialog
        workspaceId={workspaceId}
        asset={item}
        open={editing}
        onOpenChange={setEditing}
      />
      <AssetLabelsDialog
        workspaceId={workspaceId}
        assets={[item]}
        open={printing}
        onOpenChange={setPrinting}
      />
      {labelPrinting.dialog}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("assets:detail.deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("assets:detail.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={confirmDelete}
            >
              {t("assets:detail.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
