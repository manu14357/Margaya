import type { AppKey } from "@margaya/apps";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Switch } from "@/components/ui/switch";
import type { AiSettings, AiSettingsPatch } from "@/fetchers/ai/ai";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { APP_NAME_KEYS } from "@/lib/workspace-apps";

/**
 * AI per module: one switch for each module that is on. Off hides AI there
 * and the server refuses its calls. Not shown while no module is on.
 */
export function AiAppsSection({
  workspaceId,
  settings,
  onSave,
  pending,
}: {
  workspaceId: string;
  settings: AiSettings;
  onSave: (patch: Omit<AiSettingsPatch, "workspaceId">) => Promise<boolean>;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const { enabledKeys } = useWorkspaceApps(workspaceId);
  const { enabled, disabledApps } = settings.workspace;
  if (enabledKeys.length === 0) return null;
  const change = (app: AppKey, on: boolean) =>
    void onSave({
      disabledApps: on
        ? disabledApps.filter((key) => key !== app)
        : [...disabledApps, app],
    });
  return (
    <SettingsSection
      title={t("ai:workspace.appsTitle")}
      description={t("ai:workspace.appsDescription")}
    >
      <SettingsGroup>
        {enabledKeys.map((app) => (
          <SettingsRow
            key={app}
            label={t(APP_NAME_KEYS[app])}
            htmlFor={`ai-app-${app}`}
          >
            <Switch
              id={`ai-app-${app}`}
              checked={enabled && !disabledApps.includes(app)}
              disabled={!enabled || pending}
              onCheckedChange={(next) => change(app, next)}
            />
          </SettingsRow>
        ))}
      </SettingsGroup>
    </SettingsSection>
  );
}
