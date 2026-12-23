import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
} from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { PlanningSettings } from "@/fetchers/planning/planning";
import { usePlanningMutations } from "@/hooks/mutations/planning/use-planning-mutations";
import { usePlanningSettings } from "@/hooks/queries/planning/use-planning";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { FieldProblem } from "./planning-ui";

type NumberKey = Exclude<keyof PlanningSettings, "nightlyRun">;

const LIMITS: Record<NumberKey, [number, number]> = {
  horizonWeeks: [4, 104],
  defaultLeadTimeDays: [0, 365],
  timeFenceDays: [0, 365],
  toleranceDays: [0, 60],
};

/** How far a run looks ahead, what it leaves alone, and the nightly run. */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const base = useId();
  const settings = usePlanningSettings(workspaceId);
  const { settings: saving } = usePlanningMutations(workspaceId);
  const mayChange = useWorkspacePermission().canUpdatePlanning();
  const save = (patch: Partial<PlanningSettings>) =>
    saving.mutate(patch, {
      onSuccess: () => toast.success(t("planning:settings.saved")),
      onError: (error) =>
        toast.error(errorText(error, t("planning:settings.saveFailed"))),
    });
  const numbers: { key: NumberKey; label: string; description: string }[] = [
    {
      key: "horizonWeeks",
      label: t("planning:settings.horizon"),
      description: t("planning:settings.horizonHint"),
    },
    {
      key: "defaultLeadTimeDays",
      label: t("planning:settings.leadTime"),
      description: t("planning:settings.leadTimeHint"),
    },
    {
      key: "timeFenceDays",
      label: t("planning:settings.timeFence"),
      description: t("planning:settings.timeFenceHint"),
    },
    {
      key: "toleranceDays",
      label: t("planning:settings.tolerance"),
      description: t("planning:settings.toleranceHint"),
    },
  ];
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6"
      data-slot="settings-page"
      data-width="narrow"
    >
      <SettingsSection
        title={t("planning:settings.title")}
        description={
          mayChange
            ? t("planning:settings.description")
            : t("planning:settings.readOnly")
        }
      >
        {settings.isPending ? (
          <Skeleton className="h-56 w-full rounded-lg" />
        ) : !settings.data ? (
          <LoadError onRetry={() => void settings.refetch()} />
        ) : (
          <SettingsGroup>
            {numbers.map((one) => (
              <SettingsRow
                key={one.key}
                label={one.label}
                htmlFor={`${base}-${one.key}`}
                description={one.description}
              >
                <NumberField
                  id={`${base}-${one.key}`}
                  value={settings.data[one.key]}
                  limits={LIMITS[one.key]}
                  disabled={!mayChange || saving.isPending}
                  onSave={(value) => save({ [one.key]: value })}
                />
              </SettingsRow>
            ))}
            <SettingsRow
              label={t("planning:settings.nightly")}
              htmlFor={`${base}-nightly`}
              description={t("planning:settings.nightlyHint")}
            >
              <Switch
                id={`${base}-nightly`}
                checked={settings.data.nightlyRun}
                disabled={!mayChange || saving.isPending}
                onCheckedChange={(next) => save({ nightlyRun: next === true })}
              />
            </SettingsRow>
          </SettingsGroup>
        )}
      </SettingsSection>
    </div>
  );
}

function NumberField({
  id,
  value,
  limits,
  disabled,
  onSave,
}: {
  id: string;
  value: number;
  limits: [number, number];
  disabled: boolean;
  onSave: (value: number) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(String(value));
  const [shown, setShown] = useState(value);
  const [left, setLeft] = useState(false);
  if (shown !== value) {
    setShown(value);
    setText(String(value));
  }
  const parsed = Number(text);
  const valid =
    /^\d+$/.test(text) && parsed >= limits[0] && parsed <= limits[1];
  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <Input
        id={id}
        inputMode="numeric"
        className="w-24"
        value={text}
        disabled={disabled}
        aria-invalid={!valid || undefined}
        onChange={(event) => {
          setLeft(false);
          setText(event.target.value.trim());
        }}
        onBlur={() => {
          setLeft(true);
          if (valid && parsed !== value) onSave(parsed);
        }}
      />
      {left && !valid && (
        <FieldProblem>
          {t("planning:common.wholeProblem", {
            min: limits[0],
            max: limits[1],
          })}
        </FieldProblem>
      )}
    </div>
  );
}
