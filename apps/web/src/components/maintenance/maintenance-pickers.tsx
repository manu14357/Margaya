import { useTranslation } from "react-i18next";
import type { WorkCenter } from "@/fetchers/maintenance/maintenance";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import {
  useFailureModes,
  useProcesses,
  useWorkCenters,
} from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { OptionSelect } from "./maintenance-common";

// Pickers over the workspace's work centers, assets and failure modes. Each
// keeps the current value listed even when it is inactive or retired.

type PickerProps = {
  id?: string;
  workspaceId: string;
  value: string | null;
  onChange: (value: string | null) => void;
  label?: string;
  size?: "sm" | "lg";
};

export function WorkCenterOptions({
  id,
  workspaceId,
  value,
  onChange,
  label,
  noneLabel,
  size,
  className,
  onPick,
}: PickerProps & {
  /** Replaces "None", e.g. "All work centers" in a filter. */
  noneLabel?: string;
  className?: string;
  /** The chosen work center itself (null for none), e.g. to prefill its asset. */
  onPick?: (center: WorkCenter | null) => void;
}) {
  const { t } = useTranslation();
  const { canReadWorkCenters } = useWorkspacePermission();
  const list = useWorkCenters(
    workspaceId,
    { active: "all" },
    canReadWorkCenters(),
  );
  const items = list.data?.items ?? [];
  const options = items
    .filter((item) => item.active || item.id === value)
    .map((item) => ({ value: item.id, label: item.name }));
  return (
    <OptionSelect
      id={id}
      label={label}
      value={value}
      size={size}
      className={className}
      onChange={(next) => {
        onChange(next);
        onPick?.(items.find((item) => item.id === next) ?? null);
      }}
      noneLabel={noneLabel ?? t("maintenance:common.none")}
      options={options}
    />
  );
}

export function AssetOptions({
  id,
  workspaceId,
  value,
  onChange,
  label,
  size,
}: PickerProps) {
  const { t } = useTranslation();
  const { canReadAssets } = useWorkspacePermission();
  const list = useAssets(
    workspaceId,
    { kind: "asset", limit: 5000 },
    canReadAssets(),
  );
  const options = (list.data?.items ?? [])
    .filter((item) => item.status !== "retired" || item.id === value)
    .map((item) => ({ value: item.id, label: `${item.code} · ${item.name}` }));
  return (
    <OptionSelect
      id={id}
      label={label}
      value={value}
      size={size}
      onChange={onChange}
      noneLabel={t("maintenance:common.none")}
      options={options}
    />
  );
}

export function FailureModeOptions({
  id,
  workspaceId,
  value,
  onChange,
  label,
  size,
}: PickerProps) {
  const { t } = useTranslation();
  const list = useFailureModes(workspaceId);
  const options = (list.data?.items ?? [])
    .filter((item) => item.active || item.id === value)
    .map((item) => ({ value: item.id, label: item.name }));
  return (
    <OptionSelect
      id={id}
      label={label}
      value={value}
      size={size}
      onChange={onChange}
      noneLabel={t("maintenance:common.none")}
      options={options}
    />
  );
}

/** Checkboxes over a set of options; used for processes and work centers. */
export function CheckList({
  legend,
  options,
  value,
  onChange,
  empty,
  className,
}: {
  legend: string;
  options: readonly { value: string; label: string }[];
  value: readonly string[];
  onChange: (value: string[]) => void;
  empty: string;
  className?: string;
}) {
  const chosen = new Set(value);
  return (
    <fieldset className={cn("space-y-1.5", className)}>
      <legend className="font-medium text-sm">{legend}</legend>
      {options.length === 0 ? (
        <p className="text-muted-foreground text-xs">{empty}</p>
      ) : (
        <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
          {options.map((option) => (
            <label
              key={option.value}
              className="flex min-h-8 cursor-pointer items-center gap-2 text-sm pointer-coarse:min-h-11"
            >
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={chosen.has(option.value)}
                onChange={(event) =>
                  onChange(
                    event.target.checked
                      ? [...value, option.value]
                      : value.filter((item) => item !== option.value),
                  )
                }
              />
              {option.label}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export function useProcessOptions(workspaceId: string, enabled = true) {
  const list = useProcesses(workspaceId, enabled);
  return (list.data?.items ?? []).map((item) => ({
    value: item.id,
    label: item.name,
  }));
}
