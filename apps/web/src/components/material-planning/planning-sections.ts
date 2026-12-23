import {
  CalendarClock,
  ClipboardList,
  Grid3x3,
  History,
  ListChecks,
  type LucideIcon,
  Settings2,
  Truck,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const PLANNING_TABS = [
  "worklist",
  "planned",
  "grids",
  "forecast",
  "outbound",
  "runs",
  "settings",
] as const;
export type PlanningTab = (typeof PLANNING_TABS)[number];

export function isPlanningTab(value: unknown): value is PlanningTab {
  return (
    typeof value === "string" &&
    (PLANNING_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<PlanningTab, LucideIcon> = {
  worklist: ListChecks,
  planned: ClipboardList,
  grids: Grid3x3,
  forecast: CalendarClock,
  outbound: Truck,
  runs: History,
  settings: Settings2,
};

/** The tabs this person may open, in order; the API checks every request again. */
export function usePlanningSections(workspaceId: string) {
  const { t } = useTranslation();
  const {
    canReadPlanning,
    canUpdatePlanning,
    canReadSalesOrders,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const onDevice = useSharedDeviceMode();
  const read = canReadPlanning();
  const allowed: Record<PlanningTab, boolean> = {
    worklist: read,
    planned: read,
    grids: read,
    forecast: read,
    // What leaves soon is sales orders: their app and their read right.
    outbound: read && isEnabled("sales") && canReadSalesOrders(),
    runs: read,
    settings: canUpdatePlanning(),
  };
  const labels: Record<PlanningTab, string> = {
    worklist: t("planning:tabs.worklist"),
    planned: t("planning:tabs.planned"),
    grids: t("planning:tabs.grids"),
    forecast: t("planning:tabs.forecast"),
    outbound: t("planning:tabs.outbound"),
    runs: t("planning:tabs.runs"),
    settings: t("planning:tabs.settings"),
  };
  const sections = PLANNING_TABS.filter((key) => allowed[key] && !onDevice).map(
    (key) => ({
      key,
      label: labels[key],
      icon: TAB_ICONS[key],
    }),
  );
  return { sections, isLoading: isCheckingPermissions };
}
