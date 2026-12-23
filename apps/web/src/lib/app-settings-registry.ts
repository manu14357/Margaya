import type { AppKey } from "@margaya/apps";
import type { ComponentType } from "react";

// Module options. A module is switched on or off in Customize sidebar →
// Modules; a module with workspace options adds them by registering one
// section component from its registrations module (imported in
// feature-registrations.ts). The section shows in Settings → Manufacturing →
// the module (components/settings/module-settings-page.tsx), which the
// module's row in Customize links to, and reads and saves through its own
// hooks, which the API checks against the module's own schema.

export type AppSettingsSectionProps = {
  workspaceId: string;
  /** workspace:manage_settings; without it the section is read-only. */
  canManage: boolean;
  /** Off where the surrounding page or dialog already names the module. */
  showTitle?: boolean;
};

const sections = new Map<AppKey, ComponentType<AppSettingsSectionProps>>();

export function registerAppSettingsSection(
  appKey: AppKey,
  component: ComponentType<AppSettingsSectionProps>,
) {
  sections.set(appKey, component);
}

export function getAppSettingsSection(
  appKey: AppKey,
): ComponentType<AppSettingsSectionProps> | null {
  return sections.get(appKey) ?? null;
}

/** Test helper. */
export function resetAppSettingsSections() {
  sections.clear();
}
