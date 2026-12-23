import {
  BadgeDollarSign,
  FileDown,
  FolderKanban,
  type LucideIcon,
  Receipt,
  ReceiptText,
  Scale,
  Settings2,
  Warehouse,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const COSTING_TABS = [
  "projects",
  "expenses",
  "rates",
  "variance",
  "valuation",
  "exports",
  "billing",
  "settings",
] as const;
export type CostingTab = (typeof COSTING_TABS)[number];

const TAB_ICONS: Record<CostingTab, LucideIcon> = {
  projects: FolderKanban,
  expenses: Receipt,
  rates: BadgeDollarSign,
  variance: Scale,
  valuation: Warehouse,
  exports: FileDown,
  billing: ReceiptText,
  settings: Settings2,
};

/**
 * The Costing tabs this person may open, in order. The page's tab row and
 * the sidebar panel both read it, so they always agree. Kept apart from the
 * page so the panel does not pull the page's code into the shell.
 */
export function useCostingSections() {
  const { t } = useTranslation();
  const {
    canReadCosts,
    canReadCostRates,
    canCreateExpenses,
    canReadExpenses,
    canApproveExpenses,
    canManageWebhooks,
    canCreateSalesInvoices,
    canReadSalesPrices,
    isCheckingPermissions,
  } = useWorkspacePermission();

  const allowed: Record<CostingTab, boolean> = {
    projects: canReadCosts(),
    expenses: canCreateExpenses() || canReadExpenses() || canApproveExpenses(),
    rates: canReadCostRates(),
    // The purchase price variance of approved supplier bills.
    variance: canReadCosts(),
    // Stock value by item and site (the Inventory app must be on).
    valuation: canReadCosts(),
    exports: canReadCosts(),
    // Draft invoices of billable work: costs, invoices and prices.
    billing: canReadCosts() && canCreateSalesInvoices() && canReadSalesPrices(),
    // workspace:manage_settings, as on the app's settings page.
    settings: canManageWebhooks(),
  };
  const labels: Record<CostingTab, string> = {
    projects: t("costing:tabs.projects"),
    expenses: t("costing:tabs.expenses"),
    rates: t("costing:tabs.rates"),
    variance: t("costing:tabs.variance"),
    valuation: t("costing:tabs.valuation"),
    exports: t("costing:tabs.exports"),
    billing: t("costing:tabs.billing"),
    settings: t("costing:tabs.settings"),
  };
  const sections = COSTING_TABS.filter((key) => allowed[key]).map((key) => ({
    key,
    label: labels[key],
    icon: TAB_ICONS[key],
  }));
  return { sections, isLoading: isCheckingPermissions };
}
