import {
  Building2,
  FileQuestion,
  Inbox,
  LayoutDashboard,
  type LucideIcon,
  PackageX,
  ReceiptText,
  Settings2,
  ShoppingCart,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const PURCHASING_TABS = [
  "orders",
  "returns",
  "requests",
  "suppliers",
  "quotes",
  "bills",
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
  returns: PackageX,
  requests: Inbox,
  suppliers: Building2,
  quotes: FileQuestion,
  bills: ReceiptText,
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
    canReadSupplierBills,
    canManageWorkspace,
    isCheckingPermissions,
  } = useWorkspacePermission();

  const allowed: Record<PurchasingTab, boolean> = {
    orders: canReadPurchaseOrders(),
    returns: canReadPurchaseOrders(),
    requests: canReadPurchaseOrders(),
    suppliers: canReadSuppliers(),
    quotes: canReadRfqs(),
    bills: canReadSupplierBills(),
    dashboard: canReadPurchaseOrders(),
    settings: canManageWorkspace(),
  };
  const labels: Record<PurchasingTab, string> = {
    orders: t("purchasing:tabs.orders"),
    returns: t("purchasing:tabs.returns"),
    requests: t("purchasing:tabs.requests"),
    suppliers: t("purchasing:tabs.suppliers"),
    quotes: t("purchasing:tabs.quotes"),
    bills: t("purchasing:tabs.bills"),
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
