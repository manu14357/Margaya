import { TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImportMatch } from "@/components/ai-people/import-match";
import { ImportProblems } from "@/components/record-import/import-problems";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
  WorkCenter,
  WorkCenterDeleteResult,
  WorkCenterImportResult,
} from "@/fetchers/maintenance/maintenance";
import {
  useCreateWorkCenter,
  useImportWorkCenters,
  useUpdateWorkCenter,
} from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { toast } from "@/lib/toast";
import {
  errorText,
  OptionSelect,
  useMaintenanceLabels,
} from "./maintenance-common";
import {
  AssetOptions,
  CheckList,
  useProcessOptions,
} from "./maintenance-pickers";

type TimeUnit = "minutes" | "hours";

// The import file's column names (the API's CSV_COLUMNS), shown as help.
const WORK_CENTER_CSV_COLUMNS = [
  "name",
  "description",
  "department",
  "asset_code",
  "default_time_unit",
  "always_on",
  "active",
  "processes",
] as const;

type FormState = {
  name: string;
  description: string;
  department: string;
  assetId: string | null;
  defaultTimeUnit: TimeUnit;
  alwaysOn: boolean;
  processIds: string[];
};

function initialState(center: WorkCenter | null | undefined): FormState {
  return {
    name: center?.name ?? "",
    description: center?.description ?? "",
    department: center?.department ?? "",
    assetId: center?.asset?.id ?? null,
    defaultTimeUnit: center?.defaultTimeUnit ?? "minutes",
    alwaysOn: center?.alwaysOn ?? false,
    processIds: center?.processes.map((process) => process.id) ?? [],
  };
}

/** Adds a work center, or edits one. Rates live in Costing, never here. */
export function WorkCenterFormDialog({
  workspaceId,
  workCenter,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  workCenter?: WorkCenter | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (id: string) => void;
}) {
  const { t } = useTranslation();
  const labels = useMaintenanceLabels();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const create = useCreateWorkCenter(workspaceId);
  const update = useUpdateWorkCenter();
  const processOptions = useProcessOptions(workspaceId, open);
  const [form, setForm] = useState<FormState>(() => initialState(workCenter));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initialState(workCenter));
      setError(null);
    }
  }
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const body = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      department: form.department.trim() || null,
      assetId: form.assetId,
      defaultTimeUnit: form.defaultTimeUnit,
      alwaysOn: form.alwaysOn,
      processIds: form.processIds,
    };
    try {
      const saved = workCenter
        ? await update.mutateAsync({ id: workCenter.id, json: body })
        : await create.mutateAsync(body);
      toast.success(
        workCenter
          ? t("maintenance:workCenters.saved")
          : t("maintenance:workCenters.added"),
      );
      onOpenChange(false);
      onSaved?.(saved.id);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:workCenters.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {workCenter
                ? t("maintenance:workCenters.editTitle")
                : t("maintenance:workCenters.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("maintenance:workCenters.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={id("name")}>
                  {t("maintenance:workCenters.name")}
                </Label>
                <Input
                  id={id("name")}
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => set("name", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("department")}>
                  {t("maintenance:workCenters.department")}
                </Label>
                <Input
                  id={id("department")}
                  maxLength={120}
                  value={form.department}
                  onChange={(event) => set("department", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("asset")}>
                  {t("maintenance:workCenters.machine")}
                </Label>
                <AssetOptions
                  id={id("asset")}
                  workspaceId={workspaceId}
                  value={form.assetId}
                  onChange={(value) => set("assetId", value)}
                />
                <p className="text-muted-foreground text-xs">
                  {t("maintenance:workCenters.machineHint")}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id("unit")}>
                  {t("maintenance:workCenters.timeUnit")}
                </Label>
                <OptionSelect
                  id={id("unit")}
                  value={form.defaultTimeUnit}
                  onChange={(value) =>
                    set(
                      "defaultTimeUnit",
                      value === "hours" ? "hours" : "minutes",
                    )
                  }
                  options={[
                    { value: "minutes", label: labels.timeUnit.minutes },
                    { value: "hours", label: labels.timeUnit.hours },
                  ]}
                />
              </div>
            </div>
            <label
              className="flex min-h-8 items-center gap-2 text-sm"
              htmlFor={id("always")}
            >
              <Switch
                id={id("always")}
                checked={form.alwaysOn}
                onCheckedChange={(checked) => set("alwaysOn", Boolean(checked))}
              />
              {t("maintenance:workCenters.alwaysOn")}
            </label>
            <CheckList
              legend={t("maintenance:workCenters.processes")}
              options={processOptions}
              value={form.processIds}
              onChange={(value) => set("processIds", value)}
              empty={t("maintenance:workCenters.noProcesses")}
            />
            <div className="space-y-1.5">
              <Label htmlFor={id("description")}>
                {t("maintenance:workCenters.notes")}
              </Label>
              <Textarea
                id={id("description")}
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

/** CSV import: check first (nothing saved), then import all rows or none. */
export function WorkCenterImportDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const fileId = useId();
  const run = useImportWorkCenters(workspaceId);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<WorkCenterImportResult | null>(null);
  // An API from before this field existed sends none; read that as "none".
  const ignored = result?.ignoredColumns ?? [];
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setCsv("");
      setFileName("");
      setResult(null);
      setError(null);
    }
  }

  const go = async (dryRun: boolean) => {
    setError(null);
    try {
      const outcome = await run.mutateAsync({ csv, dryRun });
      setResult(outcome);
      if (!dryRun && outcome.problems.length === 0) {
        toast.success(
          t("maintenance:import.done", {
            created: outcome.created,
            updated: outcome.updated,
          }),
        );
        onOpenChange(false);
      }
    } catch (caught) {
      setError(errorText(caught, t("maintenance:import.error")));
    }
  };

  const canImport = result?.dryRun === true && result.problems.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("maintenance:import.title")}</DialogTitle>
          <DialogDescription>
            {t("maintenance:import.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor={fileId}>{t("maintenance:import.file")}</Label>
            <Input
              id={fileId}
              type="file"
              accept=".csv,text/csv"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                setResult(null);
                setError(null);
                setCsv("");
                if (!file) return;
                if (file.size > 1024 * 1024) {
                  setError(t("maintenance:import.tooBig"));
                  return;
                }
                setFileName(file.name);
                setCsv(await file.text());
              }}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {t("maintenance:import.columns", {
              columns: WORK_CENTER_CSV_COLUMNS.join(", "),
            })}
          </p>
          <ImportMatch
            kind="work_centers"
            csv={csv}
            onApply={(next) => {
              setCsv(next);
              setResult(null);
              setError(null);
            }}
          />
          {result && (
            <div className="space-y-2 text-sm" aria-live="polite">
              {ignored.length > 0 && (
                <Alert variant="warning">
                  <TriangleAlert aria-hidden />
                  <AlertTitle>
                    {t("maintenance:import.ignoredTitle")}
                  </AlertTitle>
                  <AlertDescription>
                    {t("maintenance:import.ignoredColumns", {
                      columns: ignored.join(", "),
                    })}
                  </AlertDescription>
                </Alert>
              )}
              {result.problems.length === 0 ? (
                <p>
                  {t("maintenance:import.preview", {
                    created: result.created,
                    updated: result.updated,
                  })}
                </p>
              ) : (
                <>
                  <p className="font-medium">
                    {t("maintenance:import.problems")}
                  </p>
                  <ImportProblems problems={result.problems} />
                </>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive-foreground text-sm">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("maintenance:common.cancel")}
          </Button>
          {canImport ? (
            <Button loading={run.isPending} onClick={() => void go(false)}>
              {t("maintenance:import.run")}
            </Button>
          ) : (
            <Button
              variant="outline"
              disabled={!csv}
              loading={run.isPending}
              onClick={() => void go(true)}
              aria-describedby={fileName ? undefined : fileId}
            >
              {t("maintenance:import.check")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What a refused delete names, written out. */
export function useReferenceText() {
  const { t } = useTranslation();
  return (references: WorkCenterDeleteResult["references"]) =>
    references
      .map((reference) =>
        reference.key === "orders"
          ? t("maintenance:workCenters.refOrders", { count: reference.count })
          : reference.key === "plans"
            ? t("maintenance:workCenters.refPlans", { count: reference.count })
            : reference.key === "routings"
              ? t("maintenance:workCenters.refRoutings", {
                  count: reference.count,
                })
              : reference.key === "work_orders"
                ? t("maintenance:workCenters.refWorkOrders", {
                    count: reference.count,
                  })
                : reference.key === "machines"
                  ? t("maintenance:workCenters.refMachines", {
                      count: reference.count,
                    })
                  : t("maintenance:workCenters.refProcesses", {
                      count: reference.count,
                    }),
      )
      .join(", ");
}
