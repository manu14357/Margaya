import {
  Archive,
  ArchiveRestore,
  ClipboardCheck,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { InspectionChecklist } from "@/fetchers/inspection/inspection";
import {
  useDeleteChecklist,
  useUpdateChecklist,
} from "@/hooks/mutations/inspection/use-inspection-mutations";
import { useInspectionChecklists } from "@/hooks/queries/inspection/use-inspections";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import ChecklistEditor from "./checklist-editor";
import { inspectionError } from "./inspection-badges";

/**
 * Settings → Projects → Inspections: the project's checklists, with the
 * builder to create and edit them. Editing needs project:update, the same
 * check the API makes; editing items starts a new version, so past results
 * keep the items they were recorded against.
 */
export default function ChecklistSettings({
  projectId,
  workspaceId,
}: {
  projectId: string;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const { canUpdateProjects } = useWorkspacePermission();
  const canEdit = canUpdateProjects();
  const { data, isPending, isError, refetch } = useInspectionChecklists(
    projectId,
    { includeArchived: true },
  );
  const update = useUpdateChecklist();
  const remove = useDeleteChecklist();
  const [editing, setEditing] = useState<InspectionChecklist | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<InspectionChecklist | null>(null);

  if (isPending) {
    return (
      <div className="space-y-2">
        {["a", "b", "c"].map((key) => (
          <Skeleton key={key} className="h-14 w-full rounded-md" />
        ))}
      </div>
    );
  }
  if (isError || !data) {
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center">
        <p className="text-muted-foreground text-sm">
          {t("inspections:settings.loadError")}
        </p>
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          {t("inspections:settings.retry")}
        </Button>
      </div>
    );
  }

  const setArchived = (checklist: InspectionChecklist, archived: boolean) =>
    update.mutate(
      { id: checklist.id, archived },
      {
        onSuccess: () =>
          toast.success(
            archived
              ? t("inspections:settings.archived")
              : t("inspections:settings.restored"),
          ),
        onError: (error) =>
          toast.error(
            inspectionError(error, t("inspections:builder.saveError")),
          ),
      },
    );

  return (
    <div className="space-y-4">
      {canEdit && (
        <Button className="gap-1" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          {t("inspections:settings.newChecklist")}
        </Button>
      )}

      {data.length === 0 ? (
        <div className="rounded-xl border border-dashed px-4 py-10 text-center">
          <ClipboardCheck
            aria-hidden
            className="mx-auto mb-2 size-6 text-muted-foreground"
          />
          <p className="font-medium text-sm">
            {t("inspections:settings.emptyTitle")}
          </p>
          <p className="mt-1 text-muted-foreground text-sm">
            {t("inspections:settings.emptyDescription")}
          </p>
        </div>
      ) : (
        <ul className="divide-y rounded-xl border">
          {data.map((checklist) => (
            <li
              key={checklist.id}
              className="flex flex-wrap items-center gap-3 px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-medium text-sm">
                  <span className="truncate">{checklist.name}</span>
                  {checklist.archivedAt && (
                    <Badge variant="outline">
                      {t("inspections:settings.archivedBadge")}
                    </Badge>
                  )}
                </p>
                <p className="text-muted-foreground text-xs">
                  {t("inspections:settings.summary", {
                    count: checklist.itemCount,
                    version: checklist.currentVersion,
                    mode: t(
                      `inspections:followUpMode.${checklist.followUpMode}`,
                    ),
                  })}
                </p>
              </div>
              {canEdit && (
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("inspections:settings.edit", {
                      name: checklist.name,
                    })}
                    onClick={() => setEditing(checklist)}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={
                      checklist.archivedAt
                        ? t("inspections:settings.restore", {
                            name: checklist.name,
                          })
                        : t("inspections:settings.archive", {
                            name: checklist.name,
                          })
                    }
                    onClick={() =>
                      setArchived(checklist, !checklist.archivedAt)
                    }
                  >
                    {checklist.archivedAt ? (
                      <ArchiveRestore className="size-4" />
                    ) : (
                      <Archive className="size-4" />
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("inspections:settings.delete", {
                      name: checklist.name,
                    })}
                    onClick={() => setDeleting(checklist)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <ChecklistEditor
        open={creating || editing !== null}
        checklist={editing}
        projectId={projectId}
        workspaceId={workspaceId}
        onOpenChange={(open) => {
          if (!open) {
            setCreating(false);
            setEditing(null);
          }
        }}
      />

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("inspections:settings.deleteTitle", {
                name: deleting?.name ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("inspections:settings.deleteDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() => {
                if (!deleting) return;
                remove.mutate(deleting.id, {
                  onSuccess: () => {
                    setDeleting(null);
                    toast.success(t("inspections:settings.deleted"));
                  },
                  onError: (error) =>
                    toast.error(
                      inspectionError(
                        error,
                        t("inspections:settings.deleteError"),
                      ),
                    ),
                });
              }}
            >
              {t("common:actions.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
