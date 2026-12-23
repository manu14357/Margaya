import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import type {
  ItemStock,
  StockSettings,
  StockSettingsInput,
} from "@/fetchers/inventory/stock";
import { useUpdateStockSettings } from "@/hooks/mutations/inventory/use-stock-mutations";
import { useInspectionChecklists } from "@/hooks/queries/inspection/use-inspections";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { displayValue, fieldChanges } from "@/lib/app-record/history";
import { toast } from "@/lib/toast";
import { FormField } from "./document-fields";
import { BinPicker, QuantityInput, stockItemCode } from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";

export type PlanningTarget = {
  site: { id: string; name: string };
  settings: StockSettings | null;
};

type Form = {
  min: string;
  max: string;
  lot: string;
  lead: string;
  binId: string | null;
  projectId: string | null;
  inspect: boolean;
  checklistId: string | null;
};

const formOf = (settings: StockSettings | null): Form => ({
  min: settings?.minQuantity ?? "",
  max: settings?.maxQuantity ?? "",
  lot: settings?.reorderQuantity ?? "",
  lead: settings?.leadTimeDays?.toString() ?? "",
  binId: settings?.defaultBin?.id ?? null,
  projectId: settings?.reorderProject?.id ?? null,
  inspect: settings?.inspectOnReceipt ?? false,
  checklistId: settings?.inspectionChecklist?.id ?? null,
});

/** When an item is ordered again at one site, and how it comes in there. */
export function ItemPlanningDialog({
  workspaceId,
  item,
  target,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  item: ItemStock["item"];
  target: PlanningTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const { settings } = target;
  const save = useUpdateStockSettings(workspaceId, item.id);
  const { data: projects } = useGetProjects({ workspaceId });
  const [form, setForm] = useState<Form>(() => formOf(settings));
  const [checklistProject, setChecklistProject] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(formOf(settings));
      setChecklistProject(null);
      setError(null);
    }
  }
  const set = (patch: Partial<Form>) => {
    setError(null);
    setForm((current) => ({ ...current, ...patch }));
  };

  const projectOptions = (projects ?? []).map((project) => ({
    value: project.id,
    label: project.name,
  }));
  const checklists = useInspectionChecklists(checklistProject ?? "", {
    enabled: open && form.inspect,
  });
  const checklistOptions = (checklists.data ?? []).map((checklist) => ({
    value: checklist.id,
    label: checklist.name,
  }));
  const current = settings?.inspectionChecklist;
  if (
    current &&
    !checklistOptions.some((option) => option.value === current.id)
  ) {
    checklistOptions.unshift({ value: current.id, label: current.name });
  }

  const submit = () => {
    const quantities = [form.min, form.max, form.lot];
    if (
      quantities.some((value) => value !== "" && !isQuantity(value, true)) ||
      (form.lot !== "" && !isQuantity(form.lot))
    ) {
      setError(t("inventory:stock.planning.invalidQuantity"));
      return;
    }
    if (form.min !== "" && form.max !== "" && +form.max < +form.min) {
      setError(t("inventory:stock.planning.maxBelowMin"));
      return;
    }
    if (form.lead !== "" && !/^\d{1,4}$/.test(form.lead)) {
      setError(t("inventory:stock.planning.invalidLead"));
      return;
    }
    setError(null);
    const patch: StockSettingsInput = {
      minQuantity: form.min || null,
      maxQuantity: form.max || null,
      reorderQuantity: form.lot || null,
      leadTimeDays: form.lead === "" ? null : Number(form.lead),
      defaultBinId: form.binId,
      inspectOnReceipt: form.inspect,
    };
    // A checklist or project this person can't see stays unless they choose
    // another.
    if (
      !form.inspect ||
      form.checklistId !== (settings?.inspectionChecklist?.id ?? null)
    ) {
      patch.inspectionChecklistId = form.inspect ? form.checklistId : null;
    }
    if (form.projectId !== (settings?.reorderProject?.id ?? null)) {
      patch.reorderProjectId = form.projectId;
    }
    save.mutate(
      { siteId: target.site.id, patch },
      {
        onSuccess: () => {
          toast.success(t("inventory:stock.planning.saved"));
          onOpenChange(false);
        },
        onError: (caught) =>
          setError(errorText(caught, t("inventory:stock.planning.failed"))),
      },
    );
  };

  const quantityField = (
    name: "min" | "max" | "lot",
    label: string,
    hint: string,
  ) => (
    <FormField id={id(name)} label={label} hint={hint}>
      <QuantityInput
        id={id(name)}
        value={form[name]}
        onChange={(value) => set({ [name]: value })}
        unitCode={item.unitCode}
        decimals={item.unitDecimals}
      />
    </FormField>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t("inventory:stock.planning.title", {
                item: stockItemCode(item),
                site: target.site.name,
              })}
            </DialogTitle>
            <DialogDescription>
              {t("inventory:stock.planning.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {quantityField(
                "min",
                t("inventory:stock.planning.minLabel"),
                t("inventory:stock.planning.minHint"),
              )}
              {quantityField(
                "max",
                t("inventory:stock.planning.maxLabel"),
                t("inventory:stock.planning.maxHint"),
              )}
              {quantityField(
                "lot",
                t("inventory:stock.planning.lotLabel"),
                t("inventory:stock.planning.lotHint"),
              )}
              <FormField
                id={id("lead")}
                label={t("inventory:stock.planning.leadLabel")}
                hint={t("inventory:stock.planning.leadHint")}
              >
                <Input
                  id={id("lead")}
                  inputMode="numeric"
                  maxLength={4}
                  value={form.lead}
                  onChange={(event) => set({ lead: event.target.value.trim() })}
                />
              </FormField>
            </div>
            <FormField
              id={id("project")}
              label={t("inventory:stock.planning.projectLabel")}
              hint={
                settings?.hiddenReorderProject && form.projectId === null
                  ? t("inventory:stock.planning.projectHidden")
                  : t("inventory:stock.planning.projectHint")
              }
            >
              <OptionSelect
                id={id("project")}
                value={form.projectId}
                noneLabel={t("inventory:stock.planning.projectNone")}
                options={projectOptions}
                onChange={(projectId) => set({ projectId })}
              />
            </FormField>
            <FormField
              id={id("bin")}
              label={t("inventory:stock.planning.binLabel")}
              hint={t("inventory:stock.planning.binHint")}
            >
              <BinPicker
                id={id("bin")}
                workspaceId={workspaceId}
                siteId={target.site.id}
                noneLabel={t("inventory:stock.planning.binNone")}
                value={form.binId}
                onChange={(binId) => set({ binId })}
              />
            </FormField>
            <div className="flex items-start gap-2">
              <Checkbox
                id={id("inspect")}
                className="mt-0.5"
                checked={form.inspect}
                onCheckedChange={(checked) =>
                  set({ inspect: checked === true })
                }
              />
              <label htmlFor={id("inspect")} className="min-w-0 text-sm">
                {t("inventory:stock.planning.inspect")}
                <span className="block text-muted-foreground text-xs">
                  {t("inventory:stock.planning.inspectHint")}
                </span>
              </label>
            </div>
            {form.inspect && projectOptions.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  id={id("checklist-project")}
                  label={t("inventory:stock.planning.checklistProject")}
                >
                  <OptionSelect
                    id={id("checklist-project")}
                    value={checklistProject}
                    noneLabel={t("inventory:stock.planning.checklistChoose")}
                    options={projectOptions}
                    onChange={setChecklistProject}
                  />
                </FormField>
                <FormField
                  id={id("checklist")}
                  label={t("inventory:stock.planning.checklist")}
                  hint={
                    settings?.hiddenInspectionChecklist &&
                    form.checklistId === null
                      ? t("inventory:stock.planning.checklistHidden")
                      : undefined
                  }
                >
                  <OptionSelect
                    id={id("checklist")}
                    value={form.checklistId}
                    noneLabel={t("inventory:stock.planning.checklistNone")}
                    options={checklistOptions}
                    onChange={(checklistId) => set({ checklistId })}
                  />
                </FormField>
              </div>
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
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("inventory:stock.planning.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A planning change in the item's history, with its old and new numbers. */
export function useDescribePlanning() {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const labels: Record<string, string> = {
    minQuantity: t("inventory:stock.planning.minLabel"),
    maxQuantity: t("inventory:stock.planning.maxLabel"),
    reorderQuantity: t("inventory:stock.planning.lotLabel"),
    leadTimeDays: t("inventory:stock.planning.leadLabel"),
    defaultBin: t("inventory:stock.planning.binLabel"),
    inspectOnReceipt: t("inventory:stock.planning.inspect"),
  };
  const text = (field: string, value: string) => {
    if (!value) return t("records:history.none");
    if (field === "inspectOnReceipt") {
      return value === "true"
        ? t("records:fields.yes")
        : t("records:fields.no");
    }
    return field.endsWith("Quantity") ? format(value) : value;
  };
  return (changes: Record<string, unknown>) =>
    t("items:history.stockSettingsChanged", {
      site: displayValue(changes.site),
      changes: fieldChanges(changes)
        .map(
          ({ field, from, to }) =>
            `${labels[field] ?? field} ${text(field, from)} → ${text(field, to)}`,
        )
        .join("; "),
    });
}
