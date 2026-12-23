import {
  BookOpenCheck,
  ChartNoAxesGantt,
  ClipboardList,
  Columns3,
  HardHat,
  Layers,
  LayoutDashboard,
  type LucideIcon,
  PackageOpen,
  Settings2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const PRODUCTION_TABS = [
  "orders",
  "queue",
  "batches",
  "requests",
  "instructions",
  "dashboard",
  "analysis",
  "settings",
] as const;
export type ProductionTab = (typeof PRODUCTION_TABS)[number];

export function isProductionTab(value: unknown): value is ProductionTab {
  return (
    typeof value === "string" &&
    (PRODUCTION_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<ProductionTab, LucideIcon> = {
  orders: ClipboardList,
  queue: Columns3,
  batches: Layers,
  requests: PackageOpen,
  instructions: BookOpenCheck,
  dashboard: LayoutDashboard,
  analysis: ChartNoAxesGantt,
  settings: Settings2,
};

/** Pages outside the tab row that the panel links to. */
export const PRODUCTION_PAGE_ROUTES = {
  floor: "/dashboard/workspace/$workspaceId/production/floor",
} as const;
export type ProductionExtraPage = keyof typeof PRODUCTION_PAGE_ROUTES;

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function useProductionSections() {
  const { t } = useTranslation();
  const {
    canReadWorkOrders,
    canReadWorkInstructions,
    canManageWorkspace,
    canReadStock,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();

  const allowed: Record<ProductionTab, boolean> = {
    orders: canReadWorkOrders(),
    queue: canReadWorkOrders(),
    batches: canReadWorkOrders(),
    requests: canReadWorkOrders() || canReadStock(),
    instructions: canReadWorkInstructions(),
    dashboard: canReadWorkOrders(),
    analysis: canReadWorkOrders(),
    settings: canManageWorkspace(),
  };
  const labels: Record<ProductionTab, string> = {
    orders: t("production:tabs.orders"),
    queue: t("production:tabs.queue"),
    batches: t("production:tabs.batches"),
    requests: t("production:tabs.requests"),
    instructions: t("production:tabs.instructions"),
    dashboard: t("production:tabs.dashboard"),
    analysis: t("production:tabs.analysis"),
    settings: t("production:tabs.settings"),
  };
  // A shared device has the floor pages only; the API refuses the rest there.
  const sections = PRODUCTION_TABS.filter(
    (key) => allowed[key] && !onDevice,
  ).map((key) => ({ key, label: labels[key], icon: TAB_ICONS[key] }));
  const pages: { key: ProductionExtraPage; label: string; icon: LucideIcon }[] =
    canReadWorkOrders()
      ? [{ key: "floor", label: t("production:pages.floor"), icon: HardHat }]
      : [];
  return { sections, pages, isLoading: isCheckingPermissions };
}
