import { Plus, Workflow } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  MaintenanceProcess,
  ProcessType,
} from "@/fetchers/maintenance/maintenance";
import {
  useCreateProcess,
  useDeleteProcess,
  useUpdateProcess,
} from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import {
  useProcesses,
  useWorkCenters,
} from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  ListRowStatic,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowMenu,
  RowsSkeleton,
  useMaintenanceLabels,
} from "./maintenance-common";
import { CheckList } from "./maintenance-pickers";

const TYPES: ProcessType[] = ["process", "assembly", "inspection", "outside"];

/** Processes: the kinds of work, and the work centers that can run each. */
export function ProcessesTab({
  workspaceId,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  /** The "Add process" dialog; the page's top bar opens it. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const { canManageWorkCenters } = useWorkspacePermission();
  const manage = canManageWorkCenters();
  const list = useProcesses(workspaceId);
  const update = useUpdateProcess();
  const remove = useDeleteProcess();
  const [editing, setEditing] = useState<MaintenanceProcess | null>(null);
  const items = list.data?.items ?? [];
  const [deleting, setDeleting] = useState<MaintenanceProcess | null>(null);

  const toggle = async (process: MaintenanceProcess) => {
    try {
      await update.mutateAsync({
        id: process.id,
        json: { active: !process.active },
      });
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:processes.saveError")));
    }
  };
  const onDelete = async (process: MaintenanceProcess) => {
    try {
      await remove.mutateAsync(process.id);
      setDeleting(null);
      toast.success(t("maintenance:processes.deleted", { name: process.name }));
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:processes.deleteError")));
    }
  };

  let content: React.ReactNode;
  if (list.isPending) {
    content = <RowsSkeleton />;
  } else if (list.isError) {
    content = <LoadError onRetry={() => void list.refetch()} />;
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<Workflow aria-hidden />}
        title={t("maintenance:processes.emptyTitle")}
        description={t("maintenance:processes.emptyDescription")}
        action={
          manage ? (
            <Button size="sm" onClick={() => onAddingChange(true)}>
              <Plus aria-hidden />
              {t("maintenance:processes.add")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <ListRows label={t("maintenance:tabs.processes")}>
        {items.map((process) => (
          <li key={process.id}>
            <ListRowStatic
              title={process.name}
              muted={!process.active}
              meta={
                <>
                  {!process.active && (
                    <Badge variant="secondary">
                      {t("maintenance:processes.inactive")}
                    </Badge>
                  )}
                  <MetaLine
                    parts={[
                      labels.processType[process.type],
                      process.type === "outside"
                        ? t("maintenance:processes.bySupplier")
                        : t("maintenance:processes.workCenterCount", {
                            count: process.workCenters.length,
                          }),
                    ]}
                  />
                </>
              }
              actions={
                manage ? (
                  <RowMenu
                    label={t("maintenance:common.actionsFor", {
                      name: process.name,
                    })}
                    active={process.active}
                    onEdit={() => setEditing(process)}
                    onToggle={() => void toggle(process)}
                    onDelete={() => setDeleting(process)}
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
      <ListToolbar>
        <p className="py-1 text-muted-foreground text-xs">
          {t("maintenance:processes.formDescription")}
        </p>
      </ListToolbar>
      {content}
      <ProcessDialog
        workspaceId={workspaceId}
        process={editing}
        open={editing !== null || adding}
        onOpenChange={(open) => {
          if (open) return;
          setEditing(null);
          onAddingChange(false);
        }}
      />
      <ConfirmDelete
        name={deleting?.name ?? ""}
        description={t("maintenance:processes.deleteDescription")}
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        onConfirm={() => deleting && void onDelete(deleting)}
        pending={remove.isPending}
      />
    </div>
  );
}

function ProcessDialog({
  workspaceId,
  process,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  process: MaintenanceProcess | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const base = useId();
  const create = useCreateProcess(workspaceId);
  const update = useUpdateProcess();
  const centers = useWorkCenters(workspaceId, { active: "true" }, open);
  const [name, setName] = useState("");
  const [type, setType] = useState<ProcessType>("process");
  const [workCenterIds, setWorkCenterIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName(process?.name ?? "");
      setType(process?.type ?? "process");
      setWorkCenterIds(process?.workCenters.map((item) => item.id) ?? []);
      setError(null);
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const body = {
      name: name.trim(),
      type,
      workCenterIds: type === "outside" ? [] : workCenterIds,
    };
    try {
      if (process) await update.mutateAsync({ id: process.id, json: body });
      else await create.mutateAsync(body);
      toast.success(t("maintenance:processes.saved"));
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:processes.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {process
                ? t("maintenance:processes.editTitle")
                : t("maintenance:processes.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:processes.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${base}-name`}>
                  {t("maintenance:processes.name")}
                </Label>
                <Input
                  id={`${base}-name`}
                  required
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${base}-type`}>
                  {t("maintenance:processes.type")}
                </Label>
                <OptionSelect
                  id={`${base}-type`}
                  value={type}
                  onChange={(value) =>
                    setType((value as ProcessType | null) ?? "process")
                  }
                  options={TYPES.map((value) => ({
                    value,
                    label: labels.processType[value],
                  }))}
                />
              </div>
            </div>
            {type === "outside" ? (
              <p className="text-muted-foreground text-sm">
                {t("maintenance:processes.outsideHint")}
              </p>
            ) : (
              <CheckList
                legend={t("maintenance:processes.workCenters")}
                options={(centers.data?.items ?? []).map((item) => ({
                  value: item.id,
                  label: item.name,
                }))}
                value={workCenterIds}
                onChange={setWorkCenterIds}
                empty={t("maintenance:processes.noWorkCenters")}
              />
            )}
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("maintenance:common.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending || update.isPending}
            >
              {t("maintenance:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
