import { Plus, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImportCsvButton } from "@/components/module-help/csv-import-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  FailureMode,
  FailureModeType,
} from "@/fetchers/maintenance/maintenance";
import {
  useCreateFailureMode,
  useDeleteFailureMode,
  useUpdateFailureMode,
} from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useFailureModes } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  ListRowStatic,
  ListRows,
  LoadError,
  MetaLine,
  OptionSelect,
  RowMenu,
  RowsSkeleton,
  useMaintenanceLabels,
} from "./maintenance-common";

const TYPES: FailureModeType[] = [
  "maintenance",
  "quality",
  "operations",
  "other",
];

/** Failure modes: the "why it broke" list orders record. */
export function FailureModesTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const nameId = useId();
  const typeId = useId();
  const { canDeleteMaintenance } = useWorkspacePermission();
  const manage = canDeleteMaintenance();
  const list = useFailureModes(workspaceId);
  const create = useCreateFailureMode(workspaceId);
  const update = useUpdateFailureMode();
  const remove = useDeleteFailureMode();
  const [name, setName] = useState("");
  const [type, setType] = useState<FailureModeType>("maintenance");
  const items = list.data?.items ?? [];
  const [deleting, setDeleting] = useState<FailureMode | null>(null);

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      await create.mutateAsync({ name: name.trim(), type });
      setName("");
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:failureModes.saveError")));
    }
  };
  const toggle = async (mode: FailureMode) => {
    try {
      await update.mutateAsync({ id: mode.id, json: { active: !mode.active } });
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:failureModes.saveError")));
    }
  };
  const onDelete = async (mode: FailureMode) => {
    try {
      await remove.mutateAsync(mode.id);
      setDeleting(null);
      toast.success(t("maintenance:failureModes.deleted", { name: mode.name }));
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:failureModes.deleteError")));
    }
  };

  let content: React.ReactNode;
  if (list.isPending) {
    content = <RowsSkeleton rows={3} />;
  } else if (list.isError) {
    content = <LoadError onRetry={() => void list.refetch()} />;
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<TriangleAlert aria-hidden />}
        title={t("maintenance:failureModes.emptyTitle")}
        description={t("maintenance:failureModes.emptyDescription")}
      />
    );
  } else {
    content = (
      <ListRows label={t("maintenance:tabs.failureModes")}>
        {items.map((mode) => (
          <li key={mode.id}>
            <ListRowStatic
              title={mode.name}
              muted={!mode.active}
              meta={
                <>
                  {!mode.active && (
                    <Badge variant="secondary">
                      {t("maintenance:failureModes.inactive")}
                    </Badge>
                  )}
                  <MetaLine parts={[labels.failureModeType[mode.type]]} />
                </>
              }
              actions={
                manage ? (
                  <RowMenu
                    label={t("maintenance:common.actionsFor", {
                      name: mode.name,
                    })}
                    active={mode.active}
                    onToggle={() => void toggle(mode)}
                    onDelete={() => setDeleting(mode)}
                  />
                ) : undefined
              }
            />
          </li>
        ))}
      </ListRows>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      {manage && (
        <form
          onSubmit={add}
          aria-label={t("maintenance:failureModes.newLabel")}
          className="flex shrink-0 flex-wrap items-end gap-2 border-border/80 border-b bg-card px-3 py-2 sm:px-4"
        >
          <div className="w-full min-w-0 space-y-1 min-[480px]:w-auto min-[480px]:min-w-48 min-[480px]:max-w-96 min-[480px]:flex-1">
            <Label htmlFor={nameId} className="text-xs">
              {t("maintenance:failureModes.newLabel")}
            </Label>
            <Input
              id={nameId}
              maxLength={120}
              value={name}
              placeholder={t("maintenance:failureModes.placeholder")}
              onChange={(event) => setName(event.target.value)}
              className="h-7.5 [&_[data-slot=input]]:h-7 [&_[data-slot=input]]:text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={typeId} className="text-xs">
              {t("maintenance:failureModes.type")}
            </Label>
            <OptionSelect
              id={typeId}
              size="sm"
              value={type}
              onChange={(value) =>
                setType((value as FailureModeType | null) ?? "maintenance")
              }
              options={TYPES.map((value) => ({
                value,
                label: labels.failureModeType[value],
              }))}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={!name.trim()}
            loading={create.isPending}
          >
            <Plus aria-hidden />
            {t("maintenance:failureModes.add")}
          </Button>
          <div className="ms-auto">
            <ImportCsvButton workspaceId={workspaceId} kind="failureModes" />
          </div>
        </form>
      )}
      {content}
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={t("maintenance:failureModes.deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        onConfirm={() => deleting && void onDelete(deleting)}
        pending={remove.isPending}
      />
    </div>
  );
}
