import {
  Building2,
  ClipboardList,
  FileText,
  LayoutDashboard,
  type LucideIcon,
  ReceiptText,
  Settings2,
  Tags,
  Target,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const SALES_TABS = [
  "orders",
  "quotes",
  "invoices",
  "customers",
  "pipeline",
  "prices",
  "dashboard",
  "settings",
] as const;
export type SalesTab = (typeof SALES_TABS)[number];

export function isSalesTab(value: unknown): value is SalesTab {
  return (
    typeof value === "string" &&
    (SALES_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<SalesTab, LucideIcon> = {
  orders: ClipboardList,
  quotes: FileText,
  invoices: ReceiptText,
  customers: Building2,
  pipeline: Target,
  prices: Tags,
  dashboard: LayoutDashboard,
  settings: Settings2,
};

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function useSalesSections() {
  const { t } = useTranslation();
  const {
    canReadSalesOrders,
    canReadSalesQuotes,
    canReadSalesInvoices,
    canReadCustomers,
    canReadSalesPrices,
    canManageWorkspace,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();

  const allowed: Record<SalesTab, boolean> = {
    orders: canReadSalesOrders(),
    quotes: canReadSalesQuotes(),
    invoices: canReadSalesInvoices(),
    customers: canReadCustomers(),
    pipeline: canReadSalesQuotes(),
    prices: canReadSalesPrices(),
    dashboard: canReadSalesOrders(),
    settings: canManageWorkspace(),
  };
  const labels: Record<SalesTab, string> = {
    orders: t("sales:tabs.orders"),
    quotes: t("sales:tabs.quotes"),
    invoices: t("sales:tabs.invoices"),
    customers: t("sales:tabs.customers"),
    pipeline: t("sales:tabs.pipeline"),
    prices: t("sales:tabs.prices"),
    dashboard: t("sales:tabs.dashboard"),
    settings: t("sales:tabs.settings"),
  };
  // A shared device has none of them; the API refuses the rest there.
  const sections = SALES_TABS.filter((key) => allowed[key] && !onDevice).map(
    (key) => ({ key, label: labels[key], icon: TAB_ICONS[key] }),
  );
  return { sections, isLoading: isCheckingPermissions };
}
