import { conversionPath, convertQuantity } from "@margaya/apps";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { useStockReasons } from "@/hooks/queries/inventory/use-documents";
import { useStockItemOption } from "@/hooks/queries/inventory/use-stock-options";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { cn } from "@/lib/cn";
import { OptionSelect } from "../maintenance/maintenance-common";
import { QuantityInput } from "./pickers";
import { isQuantity } from "./quantity";

/** A labelled form field with an optional muted line under it. */
export function FormField({
  id,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p role="alert" className="text-destructive-foreground text-xs">
          {error}
        </p>
      ) : (
        hint && <p className="text-muted-foreground text-xs">{hint}</p>
      )}
    </div>
  );
}

/** The site of a form: the chosen one, else the workspace's only live one. */
export function useFormSite(workspaceId: string, chosen: string | null) {
  const sites = useSites(workspaceId);
  const live = (sites.data ?? []).filter((site) => !site.archivedAt);
  return {
    siteId: chosen ?? (live.length === 1 ? (live[0]?.id ?? null) : null),
    sites: live,
  };
}

export function useChosenItem(workspaceId: string, itemId: string | null) {
  return useStockItemOption(workspaceId, itemId).data ?? null;
}

/**
 * A quantity and, when the workspace can convert into the item's unit, the
 * unit it was counted in. `unitId` null is the item's own unit.
 */
export function QuantityWithUnit({
  workspaceId,
  id,
  itemUnit,
  quantity,
  unitId,
  onQuantityChange,
  onUnitChange,
  invalid,
  autoFocus,
}: {
  workspaceId: string;
  id: string;
  itemUnit: { id: string; code: string; decimals: number } | null;
  quantity: string;
  unitId: string | null;
  onQuantityChange: (value: string) => void;
  onUnitChange: (unitId: string | null) => void;
  invalid?: boolean;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const units = useUnits(itemUnit ? workspaceId : undefined);
  const others = itemUnit
    ? (units.data?.units ?? []).filter(
        (unit) =>
          unit.id !== itemUnit.id &&
          (unit.active || unit.id === unitId) &&
          conversionPath(
            unit.id,
            itemUnit.id,
            units.data?.conversions ?? [],
          ) !== null,
      )
    : [];
  const typed = others.find((unit) => unit.id === unitId);
  return (
    <div className="flex min-w-0 gap-2">
      <QuantityInput
        id={id}
        className="min-w-0 flex-1"
        value={quantity}
        onChange={onQuantityChange}
        unitCode={others.length > 0 ? null : itemUnit?.code}
        decimals={typed?.decimals ?? itemUnit?.decimals}
        invalid={invalid}
        autoFocus={autoFocus}
      />
      {itemUnit && others.length > 0 && (
        <OptionSelect
          // The trigger's own least width would leave the number no room.
          className="w-24 min-w-0 shrink-0"
          label={t("inventory:documents.line.unit")}
          value={unitId ?? itemUnit.id}
          options={[
            { value: itemUnit.id, label: itemUnit.code },
            ...others.map((unit) => ({ value: unit.id, label: unit.code })),
          ]}
          onChange={(next) =>
            onUnitChange(next && next !== itemUnit.id ? next : null)
          }
        />
      )}
    </div>
  );
}

/** A typed quantity in the item's own unit, the one lots are named in. */
export function useOwnQuantity(
  workspaceId: string,
  itemUnit: { id: string } | null | undefined,
  quantity: string,
  unitId: string | null,
): string {
  const units = useUnits(itemUnit && unitId ? workspaceId : undefined);
  if (!itemUnit || !unitId || !isQuantity(quantity)) return quantity;
  return (
    convertQuantity(
      quantity,
      unitId,
      itemUnit.id,
      units.data?.conversions ?? [],
    ) ?? ""
  );
}

/**
 * Why stock was changed: the workspace's reasons, scrap last. Null while the
 * workspace has none; the note carries the reason then.
 */
export function ReasonSelect({
  workspaceId,
  id,
  value,
  onChange,
  invalid,
  scrap = true,
}: {
  workspaceId: string;
  id: string;
  value: string | null;
  onChange: (reasonId: string | null) => void;
  invalid?: boolean;
  /** Scrap only takes stock away. */
  scrap?: boolean;
}) {
  const { t } = useTranslation();
  const reasons = useStockReasons(workspaceId);
  const options = (reasons.data?.reasons ?? []).filter(
    (reason) =>
      (reason.active || reason.id === value) &&
      (scrap || reason.kind !== "scrap"),
  );
  return (
    <OptionSelect
      id={id}
      className={invalid ? "border-destructive" : undefined}
      value={value}
      noneLabel={t("inventory:documents.line.chooseReason")}
      options={options.map((reason) => ({
        value: reason.id,
        label:
          reason.kind === "scrap"
            ? t("inventory:documents.line.scrapReason", { name: reason.name })
            : reason.name,
      }))}
      onChange={onChange}
    />
  );
}

/** Whether the workspace asks for a reason rather than a note. */
export function useHasReasons(workspaceId: string) {
  const reasons = useStockReasons(workspaceId);
  return (reasons.data?.reasons ?? []).some((reason) => reason.active);
}
