import {
  Activity,
  BarChart3,
  ClipboardList,
  FileCheck2,
  Gauge,
  ListChecks,
  type LucideIcon,
  Microscope,
  Settings2,
  ShieldAlert,
  Truck,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const QUALITY_TABS = [
  "issues",
  "actions",
  "inspections",
  "documents",
  "risks",
  "suppliers",
  "spc",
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
  inspections: Microscope,
  documents: FileCheck2,
  risks: ShieldAlert,
  suppliers: Truck,
  spc: Activity,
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
    canReadInspectionPlans,
    canReadControlledDocuments,
    canReadRisks,
    canReadSuppliers,
    canManageWorkspace,
    isCheckingPermissions,
  } = useWorkspacePermission();

  const allowed: Record<QualityTab, boolean> = {
    issues: canReadQualityIssues(),
    actions: canReadQualityIssues(),
    inspections: canReadInspectionPlans(),
    documents: canReadControlledDocuments(),
    risks: canReadRisks(),
    suppliers: canReadQualityIssues() && canReadSuppliers(),
    spc: canReadInspectionPlans(),
    gauges: canReadGauges(),
    dashboard: canReadQualityIssues(),
    settings: canManageWorkspace(),
  };
  const labels: Record<QualityTab, string> = {
    issues: t("quality:tabs.issues"),
    actions: t("quality:tabs.actions"),
    inspections: t("quality:tabs.inspections"),
    documents: t("quality:tabs.documents"),
    risks: t("quality:tabs.risks"),
    suppliers: t("quality:tabs.suppliers"),
    spc: t("quality:tabs.spc"),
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
