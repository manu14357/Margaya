import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { updateEngineeringSettings } from "@/fetchers/configurator/configurator";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import { useEngineeringSettings } from "@/hooks/queries/configurator/use-configurator";
import { toast } from "@/lib/toast";

/**
 * Items → Settings: the material number pattern that new material items
 * take. Empty: material items take the item sequence like any other item.
 * Admins only (item_settings:manage); the API checks it again.
 */
export function EngineeringSettingsSection({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const settings = useEngineeringSettings(workspaceId);
  const write = useEngineeringWrite(workspaceId);
  const [draft, setDraft] = useState<string | null>(null);
  const title = t("configurator:settings.title");

  if (settings.isPending) {
    return (
      <SettingsSection title={title}>
        <SettingsGroup>
          <div className="space-y-2 px-4 py-3">
            <Skeleton className="h-4 w-1/2" />
          </div>
        </SettingsGroup>
      </SettingsSection>
    );
  }
  if (settings.isError) {
    return (
      <SettingsSection title={title}>
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("configurator:errors.load")}
          </SettingsGroupMessage>
        </SettingsGroup>
      </SettingsSection>
    );
  }
  const saved = settings.data.materialNumberPattern ?? "";
  const value = draft ?? saved;
  const save = () =>
    write.mutate(
      () => updateEngineeringSettings(workspaceId, value.trim() || null),
      {
        onSuccess: () => {
          setDraft(null);
          toast.success(t("configurator:settings.saved"));
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("configurator:errors.generic"))),
      },
    );

  return (
    <SettingsSection
      title={title}
      description={t("configurator:settings.description")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("configurator:settings.pattern")}
          htmlFor="engineering-material-pattern"
          description={t("configurator:settings.patternHint")}
          stacked
        >
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="engineering-material-pattern"
              className="w-full sm:w-80"
              placeholder="{substance}-{form}-{dimension}"
              value={value}
              onChange={(event) => setDraft(event.target.value)}
            />
            {draft !== null && draft !== saved && (
              <Button size="sm" loading={write.isPending} onClick={save}>
                {t("configurator:actions.save")}
              </Button>
            )}
          </div>
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
