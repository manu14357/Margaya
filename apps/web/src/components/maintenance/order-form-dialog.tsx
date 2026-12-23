import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Textarea } from "@/components/ui/textarea";
import type {
  CreateOrderInput,
  OrderImpact,
} from "@/fetchers/maintenance/maintenance";
import { useCreateOrder } from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useMaintenanceSettings } from "@/hooks/queries/maintenance/use-maintenance";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  errorText,
  OptionSelect,
  useMaintenanceLabels,
} from "./maintenance-common";
import {
  AssetOptions,
  FailureModeOptions,
  WorkCenterOptions,
} from "./maintenance-pickers";

type Priority = NonNullable<CreateOrderInput["priority"]>;
const IMPACTS: OrderImpact[] = ["down", "impact", "planned", "none"];

type FormState = {
  projectId: string | null;
  title: string;
  description: string;
  impact: OrderImpact;
  priority: Priority | null;
  assigneeId: string | null;
  dueDate: string;
  workCenterId: string | null;
  assetId: string | null;
  suspectedFailureModeId: string | null;
};

const EMPTY: FormState = {
  projectId: null,
  title: "",
  description: "",
  impact: "impact",
  priority: null,
  assigneeId: null,
  dueDate: "",
  workCenterId: null,
  assetId: null,
  suspectedFailureModeId: null,
};

/** Raises a maintenance order: a task in a project plus its record. */
export function OrderFormDialog({
  workspaceId,
  open,
  onOpenChange,
  onSaved,
  initial,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (id: string) => void;
  /** Prefill, for example the work center or asset the order is raised from. */
  initial?: Partial<FormState>;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const ids = {
    project: useId(),
    title: useId(),
    description: useId(),
    impact: useId(),
    priority: useId(),
    assignee: useId(),
    dueDate: useId(),
    workCenter: useId(),
    asset: useId(),
    failureMode: useId(),
  };
  const create = useCreateOrder();
  const { canReadWorkCenters, canReadAssets } = useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const { data: users } = useGetActiveWorkspaceUsers(workspaceId);
  const { data: settings } = useMaintenanceSettings(workspaceId, open);
  const [form, setForm] = useState<FormState>({ ...EMPTY, ...initial });
  const [error, setError] = useState<string | null>(null);
  // The asset came from the chosen work center (not picked by hand), so a
  // different work center may replace it.
  const [assetFromCenter, setAssetFromCenter] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm({ ...EMPTY, ...initial });
      setAssetFromCenter(Boolean(initial?.assetId && initial.workCenterId));
      setError(null);
    }
  }
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const projectOptions = (projects ?? [])
    .filter((project) => !project.archivedAt)
    .map((project) => ({ value: project.id, label: project.name }));
  // Until one is picked: where floor requests go, or the only project there is.
  const projectId =
    form.projectId ??
    projectOptions.find((item) => item.value === settings?.requestProjectId)
      ?.value ??
    (projectOptions.length === 1 ? (projectOptions[0]?.value ?? null) : null);
  const downNeedsTarget =
    form.impact === "down" && !form.workCenterId && !form.assetId;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!projectId) {
      setError(t("maintenance:orderForm.pickProject"));
      return;
    }
    if (downNeedsTarget) {
      setError(t("maintenance:orderForm.downNeedsTarget"));
      return;
    }
    try {
      const order = await create.mutateAsync({
        projectId,
        title: form.title.trim(),
        ...(form.description.trim()
          ? { description: form.description.trim() }
          : {}),
        impact: form.impact,
        ...(form.priority ? { priority: form.priority } : {}),
        ...(form.assigneeId ? { assigneeIds: [form.assigneeId] } : {}),
        ...(form.dueDate
          ? // Midnight in the viewer's own time, as the task date picker does.
            { dueDate: new Date(`${form.dueDate}T00:00`).toISOString() }
          : {}),
        workCenterId: form.workCenterId,
        assetId: form.assetId,
        suspectedFailureModeId: form.suspectedFailureModeId,
        source: "reactive",
      });
      toast.success(
        t("maintenance:orderForm.raised", { number: order.number }),
      );
      onOpenChange(false);
      onSaved?.(order.id);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:orderForm.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("maintenance:orderForm.title")}</DialogTitle>
            <DialogDescription>
              {t("maintenance:orderForm.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.title}>
                {t("maintenance:orderForm.what")}
              </Label>
              <Input
                id={ids.title}
                required
                maxLength={500}
                value={form.title}
                placeholder={t("maintenance:orderForm.whatPlaceholder")}
                onChange={(event) => set("title", event.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.project}>
                  {t("maintenance:orderForm.project")}
                </Label>
                <OptionSelect
                  id={ids.project}
                  value={projectId}
                  onChange={(value) => set("projectId", value)}
                  noneLabel={t("maintenance:orderForm.chooseProject")}
                  options={projectOptions}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.impact}>
                  {t("maintenance:orderForm.impact")}
                </Label>
                <OptionSelect
                  id={ids.impact}
                  value={form.impact}
                  onChange={(value) =>
                    set("impact", (value as OrderImpact | null) ?? "none")
                  }
                  options={IMPACTS.map((value) => ({
                    value,
                    label: labels.impact[value],
                  }))}
                />
              </div>
              {canReadWorkCenters() && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.workCenter}>
                    {t("maintenance:orderForm.workCenter")}
                  </Label>
                  <WorkCenterOptions
                    id={ids.workCenter}
                    workspaceId={workspaceId}
                    value={form.workCenterId}
                    onChange={(value) => set("workCenterId", value)}
                    onPick={(center) => {
                      if (!canReadAssets()) return;
                      if (form.assetId && !assetFromCenter) return;
                      set("assetId", center?.asset?.id ?? null);
                      setAssetFromCenter(Boolean(center?.asset));
                    }}
                  />
                </div>
              )}
              {canReadAssets() && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.asset}>
                    {t("maintenance:orderForm.asset")}
                  </Label>
                  <AssetOptions
                    id={ids.asset}
                    workspaceId={workspaceId}
                    value={form.assetId}
                    onChange={(value) => {
                      set("assetId", value);
                      setAssetFromCenter(false);
                    }}
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor={ids.priority}>
                  {t("maintenance:orderForm.priority")}
                </Label>
                <OptionSelect
                  id={ids.priority}
                  value={form.priority}
                  onChange={(value) =>
                    set("priority", value as Priority | null)
                  }
                  noneLabel={t("maintenance:orderForm.priorityAuto")}
                  options={["low", "medium", "high", "urgent"].map((value) => ({
                    value,
                    label: labels.priority[value] ?? value,
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.assignee}>
                  {t("maintenance:detail.assignee")}
                </Label>
                <OptionSelect
                  id={ids.assignee}
                  value={form.assigneeId}
                  onChange={(value) => set("assigneeId", value)}
                  noneLabel={t("maintenance:orders.unassigned")}
                  options={(users?.members ?? []).map((member) => ({
                    value: member.userId,
                    label: member.user?.name ?? "",
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.dueDate}>
                  {t("maintenance:detail.dueDate")}
                </Label>
                <Input
                  id={ids.dueDate}
                  type="date"
                  value={form.dueDate}
                  onChange={(event) => set("dueDate", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.failureMode}>
                  {t("maintenance:orderForm.suspectedFailureMode")}
                </Label>
                <FailureModeOptions
                  id={ids.failureMode}
                  workspaceId={workspaceId}
                  value={form.suspectedFailureModeId}
                  onChange={(value) => set("suspectedFailureModeId", value)}
                />
              </div>
            </div>
            {downNeedsTarget && (
              <p className="text-muted-foreground text-xs">
                {t("maintenance:orderForm.downNeedsTarget")}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={ids.description}>
                {t("maintenance:orderForm.details")}
              </Label>
              <Textarea
                id={ids.description}
                maxLength={4000}
                value={form.description}
                onChange={(event) => set("description", event.target.value)}
              />
            </div>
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
            <Button type="submit" loading={create.isPending}>
              {t("maintenance:orderForm.submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
