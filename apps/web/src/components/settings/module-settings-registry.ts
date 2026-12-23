import type { AppKey } from "@margaya/apps";
import { type ComponentType, lazy } from "react";
import { getAppSettingsSection } from "@/lib/app-settings-registry";
import type { ModuleTabProps } from "@/lib/module-search";

// Which component shows a module's settings: its app's own Settings tab
// (loaded on demand), or, for Items and Costing, the section they register
// (lib/app-settings-registry). The module page's tab and Settings →
// Manufacturing → <module> mount the same component.

type TabComponent = ComponentType<ModuleTabProps>;

const tab = (load: () => Promise<{ SettingsTab: unknown }>) =>
  lazy(async () => ({ default: (await load()).SettingsTab as TabComponent }));

/** Modules whose settings are their app's Settings tab. */
export const MODULE_TABS: Partial<Record<AppKey, TabComponent>> = {
  production: tab(() => import("@/components/production/settings-tab")),
  scheduling: tab(() => import("@/components/scheduling/settings-tab")),
  planning: tab(() => import("@/components/material-planning/settings-tab")),
  inventory: tab(() => import("@/components/inventory/settings-tab")),
  lots: tab(() => import("@/components/lots/settings-tab")),
  purchasing: tab(() => import("@/components/purchasing/settings-tab")),
  sales: tab(() => import("@/components/sales/settings-tab")),
  service: tab(() => import("@/components/service/settings-tab")),
  quality: tab(() => import("@/components/quality/settings-tab")),
  maintenance: tab(() => import("@/components/maintenance/settings-tab")),
  people: tab(() => import("@/components/people/settings-tab")),
};

/** Every module has a settings page (a tab, or a registered section). */
export function hasModuleSettings(appKey: AppKey) {
  return Boolean(MODULE_TABS[appKey]) || getAppSettingsSection(appKey) !== null;
}
