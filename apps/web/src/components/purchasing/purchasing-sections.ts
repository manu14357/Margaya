import {
  Building2,
  FileQuestion,
  Inbox,
  LayoutDashboard,
  type LucideIcon,
  Settings2,
  ShoppingCart,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const PURCHASING_TABS = [
  "orders",
  "requests",
  "suppliers",
  "quotes",
  "dashboard",
  "settings",
] as const;
export type PurchasingTab = (typeof PURCHASING_TABS)[number];

export function isPurchasingTab(value: unknown): value is PurchasingTab {
  return (
    typeof value === "string" &&
    (PURCHASING_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<PurchasingTab, LucideIcon> = {
  orders: ShoppingCart,
  requests: Inbox,
  suppliers: Building2,
  quotes: FileQuestion,
  dashboard: LayoutDashboard,
  settings: Settings2,
};

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function usePurchasingSections() {
  const { t } = useTranslation();
  const {
    canReadPurchaseOrders,
    canReadSuppliers,
    canReadRfqs,
    canManageWorkspace,
    isCheckingPermissions,
  } = useWorkspacePermission();

  const allowed: Record<PurchasingTab, boolean> = {
    orders: canReadPurchaseOrders(),
    requests: canReadPurchaseOrders(),
    suppliers: canReadSuppliers(),
    quotes: canReadRfqs(),
    dashboard: canReadPurchaseOrders(),
    settings: canManageWorkspace(),
  };
  const labels: Record<PurchasingTab, string> = {
    orders: t("purchasing:tabs.orders"),
    requests: t("purchasing:tabs.requests"),
    suppliers: t("purchasing:tabs.suppliers"),
    quotes: t("purchasing:tabs.quotes"),
    dashboard: t("purchasing:tabs.dashboard"),
    settings: t("purchasing:tabs.settings"),
  };
  const sections = PURCHASING_TABS.filter((key) => allowed[key]).map((key) => ({
    key,
    label: labels[key],
    icon: TAB_ICONS[key],
  }));
  return { sections, isLoading: isCheckingPermissions };
}
