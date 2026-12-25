import { Link } from "@tanstack/react-router";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { NumberingSettings } from "@/components/numbering/numbering-settings";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  LotSettings,
  UpdateLotSettingsInput,
} from "@/fetchers/lot/settings";
import { useUpdateLotSettings } from "@/hooks/mutations/lot/use-lot-settings-mutations";
import { useLotSettings } from "@/hooks/queries/lot/use-lot-settings";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "../inventory/count-errors";
import { DaysInput, useExpiredPolicyLabels } from "./lot-setting-fields";

const ROW_SELECT = "w-full sm:w-64";
const POLICIES = ["block", "block_with_reason", "warn"] as const;
const SEQUENCES = ["lot_batch", "lot_serial", "lot_recall"] as const;

/** What holds for every batch and serial number of the workspace (admins). */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const settings = useLotSettings(workspaceId);
  const { canManageWebhooks } = useWorkspacePermission();
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6"
      data-slot="settings-page"
      data-width="narrow"
    >
      {settings.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t("lots:settings.loading")}
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      ) : !settings.data ? (
        <LoadError onRetry={() => void settings.refetch()} />
      ) : (
        <Rules workspaceId={workspaceId} settings={settings.data} />
      )}
      {/* Number formats are workspace:manage_settings, more than this page. */}
      {canManageWebhooks() && (
        <NumberingSettings
          workspaceId={workspaceId}
          canManage
          only={SEQUENCES}
          title={t("lots:settings.numbersTitle")}
          description={t("lots:settings.numbersDescription")}
        />
      )}
      <SettingsSection title={t("lots:settings.startTitle")}>
        <SettingsGroup>
          <SettingsRow
            label={t("lots:settings.trackLabel")}
            description={t("lots:settings.trackHint")}
          >
            <Button
              size="sm"
              variant="outline"
              render={
                <Link
                  to="/dashboard/workspace/$workspaceId/items"
                  params={{ workspaceId }}
                />
              }
            >
              {t("lots:settings.openItems")}
            </Button>
          </SettingsRow>
          <SettingsRow
            label={t("lots:settings.openingLabel")}
            description={t("lots:settings.openingHint")}
          >
            <Button
              size="sm"
              variant="outline"
              render={
                <Link
                  to="/dashboard/workspace/$workspaceId/inventory"
                  params={{ workspaceId }}
                  search={{ tab: "stock" }}
                />
              }
            >
              {t("lots:settings.openStock")}
            </Button>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>
    </div>
  );
}

function Rules({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: LotSettings;
}) {
  const { t } = useTranslation();
  const base = useId();
  const policies = useExpiredPolicyLabels();
  const update = useUpdateLotSettings(workspaceId);
  const projects = useGetProjects({ workspaceId });
  const save = (input: UpdateLotSettingsInput) =>
    update.mutate(input, {
      onSuccess: () => toast.success(t("lots:settings.saved")),
      onError: (caught) =>
        toast.error(inventoryErrorText(caught, t("lots:settings.failed"))),
    });
  const { recallProject } = settings;
  const options = (
    (projects.data ?? []) as {
      id: string;
      name: string;
      archivedAt?: unknown;
    }[]
  )
    .filter((project) => !project.archivedAt)
    .map((project) => ({ value: project.id, label: project.name }));
  if (
    recallProject &&
    !options.some((option) => option.value === recallProject.id)
  ) {
    options.push({ value: recallProject.id, label: recallProject.name });
  }
  return (
    <SettingsSection
      title={t("lots:settings.rulesTitle")}
      description={t("lots:settings.rulesDescription")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("lots:settings.expired.label")}
          htmlFor={`${base}-policy`}
          description={t("lots:settings.expired.hint")}
        >
          <OptionSelect
            id={`${base}-policy`}
            className={ROW_SELECT}
            value={settings.expiredPolicy}
            options={POLICIES.map((value) => ({
              value,
              label: policies[value],
            }))}
            onChange={(next) => {
              const expiredPolicy = POLICIES.find((known) => known === next);
              if (expiredPolicy) save({ expiredPolicy });
            }}
          />
        </SettingsRow>
        <SettingsRow
          label={t("lots:settings.nearExpiry.label")}
          htmlFor={`${base}-near`}
          description={t("lots:settings.nearExpiry.hint")}
        >
          <DaysInput
            id={`${base}-near`}
            value={settings.nearExpiryDays}
            onSave={(days) => days !== null && save({ nearExpiryDays: days })}
          />
        </SettingsRow>
        <SettingsRow
          label={t("lots:settings.recallProject.label")}
          htmlFor={`${base}-project`}
          description={t("lots:settings.recallProject.hint")}
          note={
            settings.hiddenRecallProject
              ? t("lots:settings.recallProject.hidden")
              : undefined
          }
        >
          <OptionSelect
            id={`${base}-project`}
            className={ROW_SELECT}
            value={recallProject?.id ?? null}
            noneLabel={t("lots:settings.recallProject.none")}
            options={options}
            onChange={(recallProjectId) => save({ recallProjectId })}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
