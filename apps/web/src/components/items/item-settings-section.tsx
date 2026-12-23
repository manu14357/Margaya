import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChangeRequestCategoriesEditor } from "@/components/change-request/change-request-dialogs";
import { EngineeringSettingsSection } from "@/components/configurator/engineering-settings-section";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { RecordFieldSettings } from "@/components/record-page/record-field-settings";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { ItemSettings } from "@/fetchers/item/item";
import { useUpdateItemSettings } from "@/hooks/mutations/item/use-item-mutations";
import { useItemSettings } from "@/hooks/queries/item/use-items";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { AppSettingsSectionProps } from "@/lib/app-settings-registry";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { NUMBER_MODES, RELEASE_CONTROLS, useItemLabels } from "./item-labels";

/**
 * Items → Settings (and the module's Settings in Customize sidebar): what a
 * change to a released revision does, and whether new items take the next
 * number or need one typed, the custom fields on items, and the change
 * request categories. Saving needs item_settings:manage (custom fields take
 * workspace:manage_settings); the API checks it again.
 */
export function ItemSettingsSection({
  workspaceId,
  showTitle = true,
}: AppSettingsSectionProps) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const { canManageItemSettings, canReadChangeRequests } =
    useWorkspacePermission();
  const canManage = canManageItemSettings();
  const settings = useItemSettings(workspaceId);
  const save = useUpdateItemSettings(workspaceId);
  const heading = showTitle ? (
    t("items:settings.title")
  ) : (
    <span className="sr-only">{t("items:settings.title")}</span>
  );

  // The custom fields and categories sit under the main settings, each as
  // its own section, once the module answers (a 403 means it is off).
  const withSubSections = (main: ReactNode) => (
    <div className="flex flex-col gap-8">
      {main}
      <RecordFieldSettings workspaceId={workspaceId} recordType="item" />
      {canManage && <EngineeringSettingsSection workspaceId={workspaceId} />}
      {canManage && canReadChangeRequests() && (
        <SettingsSection
          title={t("changeRequests:categories.title")}
          description={t("changeRequests:categories.description")}
        >
          <ChangeRequestCategoriesEditor workspaceId={workspaceId} />
        </SettingsSection>
      )}
    </div>
  );

  if (settings.isPending) {
    return (
      <SettingsSection title={heading}>
        <SettingsGroup>
          <div className="space-y-2 px-4 py-3">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-1/3" />
          </div>
        </SettingsGroup>
      </SettingsSection>
    );
  }
  if (settings.isError) {
    const off =
      settings.error instanceof HttpError && settings.error.status === 403;
    return (
      <SettingsSection title={heading}>
        <SettingsGroup>
          <SettingsGroupMessage tone={off ? "muted" : "error"}>
            {off ? t("items:settings.turnOnFirst") : t("items:states.error")}{" "}
            {!off && (
              <Button
                variant="link"
                size="xs"
                onClick={() => settings.refetch()}
              >
                {t("items:states.retry")}
              </Button>
            )}
          </SettingsGroupMessage>
        </SettingsGroup>
      </SettingsSection>
    );
  }
  const data = settings.data;

  const change = (
    body: Partial<Pick<ItemSettings, "releaseControl" | "numberMode">>,
  ) =>
    save.mutate(body, {
      onSuccess: () => toast.success(t("items:settings.saved")),
      onError: (failure) =>
        toast.error(
          failure instanceof HttpError && failure.message
            ? failure.message
            : t("items:toast.saveError"),
        ),
    });

  return withSubSections(
    <SettingsSection
      title={heading}
      description={t("items:settings.description")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("items:settings.releaseControl.label")}
          htmlFor="items-release-control"
          description={t("items:settings.releaseControl.hint")}
          note={
            data.releaseControl === "enforce"
              ? t("items:settings.releaseControl.enforceHint")
              : data.releaseControl === "warn"
                ? t("items:settings.releaseControl.warnHint")
                : t("items:settings.releaseControl.offHint")
          }
        >
          <OptionSelect
            id="items-release-control"
            className="w-full sm:w-44"
            value={data.releaseControl}
            disabled={!canManage || save.isPending}
            onChange={(value) =>
              value &&
              change({
                releaseControl: value as ItemSettings["releaseControl"],
              })
            }
            options={RELEASE_CONTROLS.map((value) => ({
              value,
              label: labels.releaseControl[value],
            }))}
          />
        </SettingsRow>
        <SettingsRow
          label={t("items:settings.numberMode.label")}
          htmlFor="items-number-mode"
          description={t("items:settings.numberMode.hint")}
        >
          <OptionSelect
            id="items-number-mode"
            className="w-full sm:w-44"
            value={data.numberMode}
            disabled={!canManage || save.isPending}
            onChange={(value) =>
              value &&
              change({ numberMode: value as ItemSettings["numberMode"] })
            }
            options={NUMBER_MODES.map((value) => ({
              value,
              label: labels.numberMode[value],
            }))}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>,
  );
}
