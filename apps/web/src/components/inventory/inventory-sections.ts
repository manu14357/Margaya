import {
  ArrowLeftRight,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  ListChecks,
  type LucideIcon,
  MapPin,
  Package,
  RefreshCw,
  ScanLine,
  Settings2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const INVENTORY_TABS = [
  "stock",
  "documents",
  "picking",
  "movements",
  "counts",
  "locations",
  "units",
  "kanban",
  "settings",
] as const;
export type InventoryTab = (typeof INVENTORY_TABS)[number];

export function isInventoryTab(value: unknown): value is InventoryTab {
  return (
    typeof value === "string" &&
    (INVENTORY_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<InventoryTab, LucideIcon> = {
  stock: Boxes,
  documents: ClipboardList,
  picking: ClipboardCheck,
  movements: ArrowLeftRight,
  counts: ListChecks,
  locations: MapPin,
  units: Package,
  kanban: RefreshCw,
  settings: Settings2,
};

/** Pages outside the tab row that the panel links to. */
export const INVENTORY_PAGE_ROUTES = {
  scan: "/dashboard/workspace/$workspaceId/inventory/scan",
} as const;
export type InventoryExtraPage = keyof typeof INVENTORY_PAGE_ROUTES;

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function useInventorySections() {
  const { t } = useTranslation();
  const {
    canReadStock,
    canMoveStock,
    canCountStock,
    canManageWorkspace,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();

  const allowed: Record<InventoryTab, boolean> = {
    stock: canReadStock(),
    documents: canReadStock(),
    picking: canReadStock(),
    movements: canReadStock(),
    counts: canReadStock() || canCountStock(),
    locations: canReadStock(),
    units: canReadStock(),
    kanban: canReadStock(),
    settings: canReadStock() && canManageWorkspace(),
  };
  const labels: Record<InventoryTab, string> = {
    stock: t("inventory:tabs.stock"),
    documents: t("inventory:tabs.documents"),
    picking: t("inventory:tabs.picking"),
    movements: t("inventory:tabs.movements"),
    counts: t("inventory:tabs.counts"),
    locations: t("inventory:tabs.locations"),
    units: t("inventory:tabs.units"),
    kanban: t("inventory:tabs.kanban"),
    settings: t("inventory:tabs.settings"),
  };
  // A shared device has the Scan page only; the API refuses the rest there.
  const sections = INVENTORY_TABS.filter(
    (key) => allowed[key] && !onDevice,
  ).map((key) => ({
    key,
    label: labels[key],
    icon: TAB_ICONS[key],
  }));
  const pages: { key: InventoryExtraPage; label: string; icon: LucideIcon }[] =
    [];
  if (canMoveStock() || canCountStock() || (onDevice && canReadStock())) {
    pages.push({
      key: "scan",
      label: t("inventory:pages.scan"),
      icon: ScanLine,
    });
  }
  return { sections, pages, isLoading: isCheckingPermissions };
}
