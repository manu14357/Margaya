import { Link } from "@tanstack/react-router";
import { Factory, Plus, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { WorkCenter } from "@/fetchers/maintenance/maintenance";
import {
  useDeleteWorkCenter,
  useSetWorkCenterActive,
} from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useWorkCenters } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  ConfirmDelete,
  DownBadge,
  EmptyState,
  errorText,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowMenu,
  RowsSkeleton,
  ToolbarSearch,
} from "./maintenance-common";
import {
  useReferenceText,
  WorkCenterFormDialog,
  WorkCenterImportDialog,
} from "./work-center-dialogs";

const SEARCH_DEBOUNCE_MS = 250;
type ActiveFilter = "true" | "false" | "all";

/** Work centers: where work runs, each up or down from its open orders. */
export type WorkCenterDialog = "add" | "import" | null;

export function WorkCentersTab({
  workspaceId,
  dialog,
  onDialogChange,
}: {
  workspaceId: string;
  /** The add and import dialogs; the page's top bar opens them too. */
  dialog: WorkCenterDialog;
  onDialogChange: (dialog: WorkCenterDialog) => void;
}) {
  const { t } = useTranslation();
  const { canManageWorkCenters } = useWorkspacePermission();
  const manage = canManageWorkCenters();
  const [active, setActive] = useState<ActiveFilter>("true");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const list = useWorkCenters(workspaceId, { active, ...(q ? { q } : {}) });
  const items = list.data?.items ?? [];
  const [editing, setEditing] = useState<WorkCenter | null>(null);
  const setActiveState = useSetWorkCenterActive();
  const remove = useDeleteWorkCenter();
  const referenceText = useReferenceText();

  const [deleting, setDeleting] = useState<WorkCenter | null>(null);
  const onDelete = async (center: WorkCenter) => {
    try {
      const result = await remove.mutateAsync(center.id);
      setDeleting(null);
      if (result.deleted) {
        toast.success(
          t("maintenance:workCenters.deleted", { name: center.name }),
        );
      } else {
        toast.error(t("maintenance:workCenters.inUse", { name: center.name }), {
          description: t("maintenance:workCenters.inUseDescription", {
            references: referenceText(result.references),
          }),
        });
      }
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:workCenters.deleteError")));
    }
  };

  const onToggle = async (center: WorkCenter) => {
    try {
      await setActiveState.mutateAsync({
        id: center.id,
        active: !center.active,
      });
      toast.success(
        center.active
          ? t("maintenance:workCenters.deactivated", { name: center.name })
          : t("maintenance:workCenters.activated", { name: center.name }),
      );
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:workCenters.saveError")));
    }
  };

  const filtered = q !== "" || active !== "true";
  let content: React.ReactNode;
  if (list.isPending) {
    content = <RowsSkeleton />;
  } else if (list.isError) {
    content = <LoadError onRetry={() => void list.refetch()} />;
  } else if (items.length === 0 && filtered) {
    content = (
      <EmptyState
        title={t("maintenance:workCenters.noMatchTitle")}
        description={t("maintenance:workCenters.noMatchDescription")}
        action={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setText("");
              setQ("");
              setActive("true");
            }}
          >
            {t("maintenance:common.clearFilters")}
          </Button>
        }
      />
    );
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<Factory aria-hidden />}
        title={t("maintenance:workCenters.emptyTitle")}
        description={t("maintenance:workCenters.emptyDescription")}
        action={
          manage ? (
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" onClick={() => onDialogChange("add")}>
                <Plus aria-hidden />
                {t("maintenance:workCenters.add")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onDialogChange("import")}
              >
                <Upload aria-hidden />
                {t("maintenance:workCenters.import")}
              </Button>
            </div>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <ListRows label={t("maintenance:tabs.workCenters")}>
        {items.map((center) => (
          <li key={center.id} className="flex min-w-0 items-center">
            <div className="min-w-0 flex-1">
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/maintenance/work-centers/$workCenterId"
                    params={{ workspaceId, workCenterId: center.id }}
                  />
                }
                title={center.name}
                muted={!center.active}
                meta={
                  <>
                    {center.active ? (
                      <DownBadge down={center.down} />
                    ) : (
                      <Badge variant="secondary">
                        {t("maintenance:workCenters.inactive")}
                      </Badge>
                    )}
                    <MetaLine
                      parts={[
                        center.department,
                        center.asset ? (
                          <span key="asset" className="font-mono">
                            {center.asset.code}
                          </span>
                        ) : null,
                        center.alwaysOn
                          ? t("maintenance:workCenters.alwaysOnBadge")
                          : null,
                      ]}
                    />
                  </>
                }
              />
            </div>
            {manage && (
              <div className="shrink-0 pe-2 sm:pe-3">
                <RowMenu
                  label={t("maintenance:common.actionsFor", {
                    name: center.name,
                  })}
                  active={center.active}
                  onEdit={() => setEditing(center)}
                  onToggle={() => void onToggle(center)}
                  onDelete={() => setDeleting(center)}
                />
              </div>
            )}
          </li>
        ))}
      </ListRows>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("maintenance:workCenters.search")}
        />
        <OptionSelect
          size="sm"
          label={t("maintenance:workCenters.activeFilter")}
          value={active}
          onChange={(value) =>
            setActive((value as ActiveFilter | null) ?? "true")
          }
          options={[
            { value: "true", label: t("maintenance:workCenters.filterActive") },
            {
              value: "false",
              label: t("maintenance:workCenters.filterInactive"),
            },
            { value: "all", label: t("maintenance:workCenters.filterAll") },
          ]}
        />
      </ListToolbar>
      {content}

      <WorkCenterFormDialog
        workspaceId={workspaceId}
        workCenter={editing}
        open={editing !== null || dialog === "add"}
        onOpenChange={(open) => {
          if (open) return;
          setEditing(null);
          onDialogChange(null);
        }}
      />
      <WorkCenterImportDialog
        workspaceId={workspaceId}
        open={dialog === "import"}
        onOpenChange={(open) => onDialogChange(open ? "import" : null)}
      />
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={t("maintenance:workCenters.deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        onConfirm={() => deleting && void onDelete(deleting)}
        pending={remove.isPending}
      />
    </div>
  );
}
