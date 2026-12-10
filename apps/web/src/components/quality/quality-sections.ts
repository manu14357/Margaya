import {
  BarChart3,
  ClipboardList,
  Gauge,
  ListChecks,
  type LucideIcon,
  Settings2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const QUALITY_TABS = [
  "issues",
  "actions",
  "gauges",
  "dashboard",
  "settings",
] as const;
export type QualityTab = (typeof QUALITY_TABS)[number];

export function isQualityTab(value: unknown): value is QualityTab {
  return (QUALITY_TABS as readonly unknown[]).includes(value);
}

const TAB_ICONS: Record<QualityTab, LucideIcon> = {
  issues: ClipboardList,
  actions: ListChecks,
  gauges: Gauge,
  dashboard: BarChart3,
  settings: Settings2,
};

/**
 * The Quality tabs this person may open, in order. The page's tab row and
 * the sidebar panel both read it, so they always agree. Kept apart from the
 * page so the panel does not pull the page's code into the shell.
 */
export function useQualitySections() {
  const { t } = useTranslation();
  const {
    canReadQualityIssues,
    canReadGauges,
    canManageWorkspace,
    isCheckingPermissions,
  } = useWorkspacePermission();

  const allowed: Record<QualityTab, boolean> = {
    issues: canReadQualityIssues(),
    actions: canReadQualityIssues(),
    gauges: canReadGauges(),
    dashboard: canReadQualityIssues(),
    settings: canManageWorkspace(),
  };
  const labels: Record<QualityTab, string> = {
    issues: t("quality:tabs.issues"),
    actions: t("quality:tabs.actions"),
    gauges: t("quality:tabs.gauges"),
    dashboard: t("quality:tabs.dashboard"),
    settings: t("quality:tabs.settings"),
  };
  const sections = QUALITY_TABS.filter((key) => allowed[key]).map((key) => ({
    key,
    label: labels[key],
    icon: TAB_ICONS[key],
  }));
  return { sections, isLoading: isCheckingPermissions };
}
