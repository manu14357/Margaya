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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  CreatePlanInput,
  MaintenancePlan,
  PlanFrequency,
} from "@/fetchers/maintenance/maintenance";
import {
  useCreatePlan,
  useUpdatePlan,
} from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useInspectionChecklists } from "@/hooks/queries/inspection/use-inspections";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { useWorkspaceProjectFeatures } from "@/hooks/use-project-features";
import { weekdayName } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import {
  errorText,
  OptionSelect,
  useMaintenanceLabels,
} from "./maintenance-common";
import { AssetOptions, WorkCenterOptions } from "./maintenance-pickers";

const FREQUENCIES: PlanFrequency[] = [
  "daily",
  "weekly",
  "monthly",
  "quarterly",
  "yearly",
];
// Sunday first, matching the API's 0..6.
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
type Priority = NonNullable<CreatePlanInput["priority"]>;

type FormState = {
  name: string;
  description: string;
  projectId: string | null;
  workCenterId: string | null;
  assetId: string | null;
  checklistId: string | null;
  assigneeId: string | null;
  frequency: PlanFrequency;
  interval: string;
  weekdays: number[];
  skipNonWorkingDays: boolean;
  priority: Priority;
  estimatedMinutes: string;
  takesOffline: boolean;
  leadDays: string;
  parts: string;
  startDate: string;
  /** Empty: calendar only. */
  usageMeter: "" | "run_hours" | "pieces";
  usageEvery: string;
};

function initialState(plan: MaintenancePlan | null | undefined): FormState {
  return {
    name: plan?.name ?? "",
    description: plan?.description ?? "",
    projectId: plan?.project?.id ?? null,
    workCenterId: plan?.workCenter?.id ?? null,
    assetId: plan?.asset?.id ?? null,
    checklistId: plan?.checklistId ?? null,
    assigneeId: plan?.assigneeId ?? null,
    frequency: plan?.frequency ?? "monthly",
    interval: String(plan?.interval ?? 1),
    weekdays: plan?.weekdays ?? [],
    skipNonWorkingDays: plan?.skipNonWorkingDays ?? true,
    priority: (plan?.priority as Priority | undefined) ?? "medium",
    estimatedMinutes: plan?.estimatedMinutes
      ? String(plan.estimatedMinutes)
      : "",
    takesOffline: plan?.takesOffline ?? false,
    leadDays: String(plan?.leadDays ?? 0),
    parts: plan?.parts ?? "",
    // Editing shows when the next order is due; moving it re-anchors the plan.
    startDate: plan?.nextDueDate ?? "",
    usageMeter: plan?.usage?.meter ?? "",
    usageEvery: plan?.usage ? String(plan.usage.every) : "",
  };
}

/** Today as a date input value, in local time. */
function todayValue() {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const toInt = (value: string, fallback: number) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

/** Creates a preventive plan, or edits one. */
export function PlanFormDialog({
  workspaceId,
  plan,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  plan?: MaintenancePlan | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useMaintenanceLabels();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const create = useCreatePlan(workspaceId);
  const update = useUpdatePlan();
  const { data: projects } = useGetProjects({ workspaceId });
  const { data: users } = useGetActiveWorkspaceUsers(workspaceId);
  const [form, setForm] = useState<FormState>(() => initialState(plan));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initialState(plan));
      setError(null);
    }
  }
  const projectFeature = useWorkspaceProjectFeatures(workspaceId);
  // The API refuses checklists of a project with Inspections turned off.
  const inspectionsOn = form.projectId
    ? projectFeature(form.projectId, "inspections")
    : false;
  const checklists = useInspectionChecklists(form.projectId ?? "", {
    enabled: open && inspectionsOn,
  });
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!form.projectId) {
      setError(t("maintenance:planForm.pickProject"));
      return;
    }
    if (form.takesOffline && !form.estimatedMinutes) {
      setError(t("maintenance:planForm.offlineNeedsDuration"));
      return;
    }
    const every = toInt(form.usageEvery, 0);
    if (form.usageMeter && every < 1) {
      setError(t("maintenance:planForm.usage.needsEvery"));
      return;
    }
    const body = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      projectId: form.projectId,
      workCenterId: form.workCenterId,
      assetId: form.assetId,
      checklistId: form.checklistId,
      assigneeId: form.assigneeId,
      frequency: form.frequency,
      interval: Math.min(Math.max(toInt(form.interval, 1), 1), 365),
      weekdays: form.frequency === "weekly" ? [...form.weekdays].sort() : [],
      skipNonWorkingDays: form.skipNonWorkingDays,
      priority: form.priority,
      estimatedMinutes: form.estimatedMinutes
        ? toInt(form.estimatedMinutes, 1)
        : null,
      takesOffline: form.takesOffline,
      leadDays: Math.min(Math.max(toInt(form.leadDays, 0), 0), 90),
      parts: form.parts.trim() || null,
      usage: form.usageMeter
        ? { meter: form.usageMeter, every: Math.min(every, 1_000_000) }
        : null,
      // Sent only when chosen or moved: an unchanged date keeps the anchor.
      ...(form.startDate && form.startDate !== (plan?.nextDueDate ?? "")
        ? { startDate: form.startDate }
        : {}),
    };
    try {
      const saved = plan
        ? await update.mutateAsync({ id: plan.id, json: body })
        : await create.mutateAsync(body);
      toast.success(
        plan
          ? t("maintenance:planForm.saved")
          : t("maintenance:planForm.created"),
      );
      onOpenChange(false);
      onSaved?.(saved.id);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:planForm.saveError")));
    }
  };

  const projectOptions = (projects ?? [])
    .filter((project) => !project.archivedAt || project.id === form.projectId)
    .map((project) => ({ value: project.id, label: project.name }));
  const userOptions = (users?.members ?? []).map((member) => ({
    value: member.userId,
    label: member.user?.name ?? "",
  }));
  const checklistOptions = (checklists.data ?? []).map((item) => ({
    value: item.id,
    label: item.name,
  }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {plan
                ? t("maintenance:planForm.editTitle")
                : t("maintenance:planForm.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:planForm.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor={id("name")}>
                  {t("maintenance:planForm.name")}
                </Label>
                <Input
                  id={id("name")}
                  required
                  maxLength={120}
                  value={form.name}
                  placeholder={t("maintenance:planForm.namePlaceholder")}
                  onChange={(event) => set("name", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("project")}>
                  {t("maintenance:planForm.project")}
                </Label>
                <OptionSelect
                  id={id("project")}
                  value={form.projectId}
                  onChange={(value) =>
                    setForm((current) => ({
                      ...current,
                      projectId: value,
                      // A checklist belongs to one project.
                      checklistId:
                        value === current.projectId
                          ? current.checklistId
                          : null,
                    }))
                  }
                  noneLabel={t("maintenance:orderForm.chooseProject")}
                  options={projectOptions}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("assignee")}>
                  {t("maintenance:planForm.assignee")}
                </Label>
                <OptionSelect
                  id={id("assignee")}
                  value={form.assigneeId}
                  onChange={(value) => set("assigneeId", value)}
                  noneLabel={t("maintenance:orders.unassigned")}
                  options={userOptions}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("wc")}>
                  {t("maintenance:orderForm.workCenter")}
                </Label>
                <WorkCenterOptions
                  id={id("wc")}
                  workspaceId={workspaceId}
                  value={form.workCenterId}
                  onChange={(value) => set("workCenterId", value)}
                  onPick={(center) => {
                    // A machine work center brings its asset when none is set.
                    if (!form.assetId && center?.asset) {
                      set("assetId", center.asset.id);
                    }
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("asset")}>
                  {t("maintenance:orderForm.asset")}
                </Label>
                <AssetOptions
                  id={id("asset")}
                  workspaceId={workspaceId}
                  value={form.assetId}
                  onChange={(value) => set("assetId", value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("frequency")}>
                  {t("maintenance:planForm.frequency")}
                </Label>
                <OptionSelect
                  id={id("frequency")}
                  value={form.frequency}
                  onChange={(value) =>
                    set(
                      "frequency",
                      (value as PlanFrequency | null) ?? "monthly",
                    )
                  }
                  options={FREQUENCIES.map((value) => ({
                    value,
                    label: labels.frequency[value],
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("interval")}>
                  {t("maintenance:planForm.interval")}
                </Label>
                <Input
                  id={id("interval")}
                  type="number"
                  min={1}
                  max={365}
                  value={form.interval}
                  onChange={(event) => set("interval", event.target.value)}
                />
              </div>
            </div>
            {form.frequency === "weekly" && (
              <fieldset className="space-y-1.5">
                <legend className="font-medium text-sm">
                  {t("maintenance:planForm.weekdays")}
                </legend>
                <div className="flex flex-wrap gap-3">
                  {WEEKDAYS.map((day) => (
                    <label
                      key={day}
                      className="flex min-h-8 items-center gap-1.5 text-sm pointer-coarse:min-h-11"
                    >
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={form.weekdays.includes(day)}
                        onChange={(event) =>
                          set(
                            "weekdays",
                            event.target.checked
                              ? [...form.weekdays, day]
                              : form.weekdays.filter((item) => item !== day),
                          )
                        }
                      />
                      {weekdayName(day, i18n.language)}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor={id("start")}>
                  {plan
                    ? t("maintenance:planForm.nextDueDate")
                    : t("maintenance:planForm.startDate")}
                </Label>
                <Input
                  id={id("start")}
                  type="date"
                  min={todayValue()}
                  value={form.startDate}
                  onChange={(event) => set("startDate", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("lead")}>
                  {t("maintenance:planForm.leadDays")}
                </Label>
                <Input
                  id={id("lead")}
                  type="number"
                  min={0}
                  max={90}
                  value={form.leadDays}
                  onChange={(event) => set("leadDays", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("minutes")}>
                  {t("maintenance:planForm.estimatedMinutes")}
                </Label>
                <Input
                  id={id("minutes")}
                  type="number"
                  min={1}
                  value={form.estimatedMinutes}
                  onChange={(event) =>
                    set("estimatedMinutes", event.target.value)
                  }
                />
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              {plan
                ? t("maintenance:planForm.nextDueHint")
                : t("maintenance:planForm.startHint")}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={id("usage")}>
                  {t("maintenance:planForm.usage.label")}
                </Label>
                <OptionSelect
                  id={id("usage")}
                  value={form.usageMeter || null}
                  onChange={(value) =>
                    set(
                      "usageMeter",
                      (value as FormState["usageMeter"] | null) ?? "",
                    )
                  }
                  noneLabel={t("maintenance:planForm.usage.none")}
                  options={[
                    {
                      value: "run_hours",
                      label: t("maintenance:planForm.usage.runHours"),
                    },
                    {
                      value: "pieces",
                      label: t("maintenance:planForm.usage.pieces"),
                    },
                  ]}
                />
              </div>
              {form.usageMeter && (
                <div className="space-y-1.5">
                  <Label htmlFor={id("every")}>
                    {form.usageMeter === "run_hours"
                      ? t("maintenance:planForm.usage.everyHours")
                      : t("maintenance:planForm.usage.everyPieces")}
                  </Label>
                  <Input
                    id={id("every")}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={1_000_000}
                    value={form.usageEvery}
                    onChange={(event) => set("usageEvery", event.target.value)}
                  />
                </div>
              )}
            </div>
            {form.usageMeter && (
              <p className="text-muted-foreground text-xs">
                {t("maintenance:planForm.usage.hint")}
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={id("priority")}>
                  {t("maintenance:orderForm.priority")}
                </Label>
                <OptionSelect
                  id={id("priority")}
                  value={form.priority}
                  onChange={(value) =>
                    set("priority", (value as Priority | null) ?? "medium")
                  }
                  options={["low", "medium", "high", "urgent"].map((value) => ({
                    value,
                    label: labels.priority[value] ?? value,
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("checklist")}>
                  {t("maintenance:planForm.checklist")}
                </Label>
                <OptionSelect
                  id={id("checklist")}
                  value={form.checklistId}
                  onChange={(value) => set("checklistId", value)}
                  disabled={!inspectionsOn}
                  noneLabel={t("maintenance:common.none")}
                  options={checklistOptions}
                />
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <label
                className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                htmlFor={id("skip")}
              >
                <Switch
                  id={id("skip")}
                  checked={form.skipNonWorkingDays}
                  onCheckedChange={(checked) =>
                    set("skipNonWorkingDays", Boolean(checked))
                  }
                />
                {t("maintenance:planForm.skipNonWorkingDays")}
              </label>
              <label
                className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                htmlFor={id("offline")}
              >
                <Switch
                  id={id("offline")}
                  checked={form.takesOffline}
                  onCheckedChange={(checked) =>
                    set("takesOffline", Boolean(checked))
                  }
                />
                {t("maintenance:planForm.takesOffline")}
              </label>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id("procedure")}>
                {t("maintenance:planForm.procedure")}
              </Label>
              <Textarea
                id={id("procedure")}
                maxLength={4000}
                value={form.description}
                onChange={(event) => set("description", event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={id("parts")}>
                {t("maintenance:planForm.parts")}
              </Label>
              <Textarea
                id={id("parts")}
                maxLength={4000}
                value={form.parts}
                placeholder={t("maintenance:planForm.partsPlaceholder")}
                onChange={(event) => set("parts", event.target.value)}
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
