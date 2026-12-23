import {
  CalendarClock,
  ChartColumn,
  ClipboardList,
  Factory,
  Gauge,
  type LucideIcon,
  Megaphone,
  MonitorPlay,
  RadioTower,
  Settings,
  TriangleAlert,
  Workflow,
  Wrench,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const MAINTENANCE_TABS = [
  "orders",
  "plans",
  "workCenters",
  "machines",
  "processes",
  "failureModes",
  "tools",
  "kpis",
  "oee",
  "settings",
] as const;
export type MaintenanceTab = (typeof MAINTENANCE_TABS)[number];

export function isMaintenanceTab(value: unknown): value is MaintenanceTab {
  return MAINTENANCE_TABS.includes(value as MaintenanceTab);
}

const TAB_ICONS: Record<MaintenanceTab, LucideIcon> = {
  orders: ClipboardList,
  plans: CalendarClock,
  workCenters: Factory,
  machines: RadioTower,
  processes: Workflow,
  failureModes: TriangleAlert,
  tools: Wrench,
  kpis: ChartColumn,
  oee: Gauge,
  settings: Settings,
};

/** Maintenance pages outside the tab row, reached from the More menu. */
export const MAINTENANCE_PAGE_ROUTES = {
  scoreboard: "/dashboard/workspace/$workspaceId/maintenance/scoreboard",
  report: "/dashboard/workspace/$workspaceId/maintenance/request",
} as const;
export type MaintenanceExtraPage = keyof typeof MAINTENANCE_PAGE_ROUTES;

/**
 * The Maintenance tabs this person may open, in order, plus the extra pages
 * they may reach (Scoreboard, Report a problem). The page and the sidebar
 * panel both read it, so they always agree. Kept apart from the page so the
 * panel does not pull the page's code into the shell.
 */
export function useMaintenanceSections() {
  const { t } = useTranslation();
  const onDevice = useSharedDeviceMode();
  const {
    canReadMaintenance,
    canCreateMaintenance,
    canReadWorkCenters,
    canReadMachines,
    canReadTools,
    canDeleteMaintenance,
    isCheckingPermissions,
  } = useWorkspacePermission();

  const labels: Record<MaintenanceTab, string> = {
    orders: t("maintenance:tabs.orders"),
    plans: t("maintenance:tabs.plans"),
    workCenters: t("maintenance:tabs.workCenters"),
    machines: t("maintenance:tabs.machines"),
    processes: t("maintenance:tabs.processes"),
    failureModes: t("maintenance:tabs.failureModes"),
    tools: t("maintenance:tabs.tools"),
    kpis: t("maintenance:tabs.kpis"),
    oee: t("maintenance:tabs.oee"),
    settings: t("maintenance:tabs.settings"),
  };
  // Work-center lists need work_center:read, machines machine_signal:read;
  // settings are for managers. On a shared device only the orders are floor
  // work (lib/shared-device.ts).
  const allowed = (item: MaintenanceTab) => {
    if (onDevice) return item === "orders" && canReadMaintenance();
    if (item === "machines") return canReadMachines();
    if (item === "tools") return canReadTools();
    if (item === "workCenters" || item === "processes")
      return canReadWorkCenters();
    if (item === "oee") return canReadMaintenance() && canReadWorkCenters();
    if (item === "settings") return canDeleteMaintenance();
    return canReadMaintenance();
  };
  const sections = MAINTENANCE_TABS.filter(allowed).map((key) => ({
    key,
    label: labels[key],
    icon: TAB_ICONS[key],
  }));

  const pages: {
    key: MaintenanceExtraPage;
    label: string;
    icon: LucideIcon;
  }[] = [];
  if (canReadMaintenance())
    pages.push({
      key: "scoreboard",
      label: t("maintenance:actions.scoreboard"),
      icon: MonitorPlay,
    });
  if (canCreateMaintenance())
    pages.push({
      key: "report",
      label: t("maintenance:actions.report"),
      icon: Megaphone,
    });

  return { sections, pages, labels, isLoading: isCheckingPermissions };
}
