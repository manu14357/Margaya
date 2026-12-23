import {
  Building2,
  CalendarClock,
  CalendarSync,
  ClipboardList,
  FileSignature,
  HardHat,
  type LucideIcon,
  PackageCheck,
  ReceiptText,
  Settings2,
  Undo2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";

export const SERVICE_TABS = [
  "jobs",
  "dispatch",
  "units",
  "contracts",
  "plans",
  "returns",
  "customers",
  "invoices",
  "settings",
] as const;
export type ServiceTab = (typeof SERVICE_TABS)[number];

export function isServiceTab(value: unknown): value is ServiceTab {
  return (
    typeof value === "string" &&
    (SERVICE_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<ServiceTab, LucideIcon> = {
  jobs: ClipboardList,
  dispatch: CalendarClock,
  units: PackageCheck,
  contracts: FileSignature,
  plans: CalendarSync,
  returns: Undo2,
  customers: Building2,
  invoices: ReceiptText,
  settings: Settings2,
};

/** Pages outside the tab row that the panel links to. */
export const SERVICE_PAGE_ROUTES = {
  floor: "/dashboard/workspace/$workspaceId/service/floor",
} as const;
export type ServiceExtraPage = keyof typeof SERVICE_PAGE_ROUTES;

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function useServiceSections() {
  const { t } = useTranslation();
  const {
    canReadServiceJobs,
    canReadServiceUnits,
    canReadServiceReturns,
    canReadServiceContracts,
    canReadCustomers,
    canReadSalesInvoices,
    canManageWorkspace,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const onDevice = useSharedDeviceMode();
  const { data: workspace } = useActiveWorkspace();
  const apps = useWorkspaceApps(workspace?.id);

  const allowed: Record<ServiceTab, boolean> = {
    jobs: canReadServiceJobs(),
    dispatch: canReadServiceJobs(),
    units: canReadServiceUnits(),
    contracts: canReadServiceContracts(),
    plans: canReadServiceUnits(),
    returns: canReadServiceReturns(),
    customers: canReadCustomers(),
    // Sales has the invoices; without it a job is invoiced from here.
    invoices:
      canReadSalesInvoices() &&
      apps.data !== undefined &&
      !apps.isEnabled("sales"),
    settings: canManageWorkspace(),
  };
  const labels: Record<ServiceTab, string> = {
    jobs: t("service:tabs.jobs"),
    dispatch: t("service:tabs.dispatch"),
    units: t("service:tabs.units"),
    contracts: t("service:tabs.contracts"),
    plans: t("service:tabs.plans"),
    returns: t("service:tabs.returns"),
    customers: t("service:tabs.customers"),
    invoices: t("sales:tabs.invoices"),
    settings: t("service:tabs.settings"),
  };
  // A shared device has the floor pages only; the API refuses the rest there.
  const sections = SERVICE_TABS.filter((key) => allowed[key] && !onDevice).map(
    (key) => ({ key, label: labels[key], icon: TAB_ICONS[key] }),
  );
  const pages: { key: ServiceExtraPage; label: string; icon: LucideIcon }[] =
    canReadServiceJobs()
      ? [{ key: "floor", label: t("service:pages.floor"), icon: HardHat }]
      : [];
  return { sections, pages, isLoading: isCheckingPermissions };
}
