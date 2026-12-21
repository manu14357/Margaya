import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useItemMethod,
  useItemMethods,
} from "@/hooks/queries/item-method/use-item-methods";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import {
  PLAN_USAGES,
  type PlanUsage,
  useInspectionLabels,
} from "./inspection-labels";

/** What the picker shows of an item: its code and name. */
export type TargetItem = {
  id: string;
  number: string;
  name: string;
  revision: string;
};

export type PlanTarget = {
  usage: PlanUsage;
  item: TargetItem | null;
  operationId: string | null;
  supplierId: string | null;
};

/** What the target needs before it can be saved, or null when complete. */
export function targetProblem(target: PlanTarget): string | null {
  if (target.usage === "receipt") {
    return target.item || target.supplierId
      ? null
      : "quality:plans.target.needItemOrSupplier";
  }
  if (!target.item) return "quality:plans.target.needItem";
  if (target.usage === "operation" && !target.operationId) {
    return "quality:plans.target.needOperation";
  }
  return null;
}

/**
 * Where a plan applies: goods in (an item, a supplier or both), an
 * operation of the item's make method, or the finished item.
 */
export function PlanTargetFields({
  workspaceId,
  value,
  onChange,
  disabled = false,
}: {
  workspaceId: string;
  value: PlanTarget;
  onChange: (next: PlanTarget) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useInspectionLabels();
  const ids = {
    usage: useId(),
    item: useId(),
    operation: useId(),
    supplier: useId(),
  };
  const apps = useWorkspaceApps(workspaceId);
  const purchasing = apps.isEnabled("purchasing");
  const methods = useItemMethods(
    workspaceId,
    value.item?.id ?? "",
    value.usage === "operation",
  );
  const method =
    methods.data?.methods.find((entry) => entry.status === "active") ??
    methods.data?.methods.find((entry) => entry.status === "draft") ??
    null;
  const detail = useItemMethod(
    workspaceId,
    value.usage === "operation" ? method?.id : null,
  );
  const operations = detail.data?.operations ?? [];
  const chosenOperation = operations.find((op) => op.id === value.operationId);

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={ids.usage}>{t("quality:plans.fields.usage")}</Label>
        <Select
          value={value.usage}
          disabled={disabled}
          onValueChange={(next) =>
            next &&
            onChange({
              ...value,
              usage: next as PlanUsage,
              operationId: null,
              supplierId: next === "receipt" ? value.supplierId : null,
            })
          }
        >
          <SelectTrigger id={ids.usage} className="w-full">
            <SelectValue>{labels.usage[value.usage]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PLAN_USAGES.map((usage) => (
              <SelectItem key={usage} value={usage}>
                {labels.usage[usage]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={ids.item}>
          {value.usage === "receipt"
            ? t("quality:plans.fields.itemOptional")
            : t("quality:plans.fields.item")}
        </Label>
        {disabled ? (
          <p className="text-sm">
            {value.item ? `${value.item.number} · ${value.item.name}` : "–"}
          </p>
        ) : (
          <PurchaseItemPicker
            id={ids.item}
            workspaceId={workspaceId}
            // The picker reads only the code and name of the chosen item.
            value={value.item as PurchaseItem | null}
            onChange={(item) =>
              onChange({
                ...value,
                item: {
                  id: item.id,
                  number: item.number,
                  name: item.name,
                  revision: item.revision ?? "",
                },
                operationId: null,
              })
            }
          />
        )}
      </div>
      {value.usage === "operation" && (
        <div className="space-y-1.5">
          <Label htmlFor={ids.operation}>
            {t("quality:plans.fields.operation")}
          </Label>
          <Select
            value={value.operationId ?? ""}
            disabled={disabled || !value.item || operations.length === 0}
            onValueChange={(next) =>
              onChange({ ...value, operationId: next ? String(next) : null })
            }
          >
            <SelectTrigger id={ids.operation} className="w-full">
              <SelectValue>
                {chosenOperation
                  ? `${chosenOperation.position + 1}. ${chosenOperation.name}`
                  : value.item && !methods.isPending && operations.length === 0
                    ? t("quality:plans.target.noOperations")
                    : t("quality:plans.target.chooseOperation")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {operations.map((operation) => (
                <SelectItem key={operation.id} value={operation.id}>
                  {operation.position + 1}. {operation.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {value.usage === "receipt" && purchasing && (
        <div className="space-y-1.5">
          <Label htmlFor={ids.supplier}>
            {t("quality:plans.fields.supplierOptional")}
          </Label>
          <SupplierPicker
            id={ids.supplier}
            workspaceId={workspaceId}
            value={value.supplierId}
            disabled={disabled}
            noneLabel={t("quality:plans.target.anySupplier")}
            onChange={(supplierId) => onChange({ ...value, supplierId })}
          />
        </div>
      )}
    </div>
  );
}
