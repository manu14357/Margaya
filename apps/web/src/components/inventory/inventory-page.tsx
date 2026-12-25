import { Navigate, useNavigate } from "@tanstack/react-router";
import { Warehouse } from "lucide-react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import {
  PageActionsOutlet,
  PageActionsProvider,
} from "@/components/common/page-actions";
import { ViewTabs } from "@/components/common/view-tabs";
import {
  EmptyState,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { ModuleIntroCard } from "@/components/module-help/module-intro-card";
import PageTitle from "@/components/page-title";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { CountsTab } from "./counts-tab";
import { DocumentsTab } from "./documents-tab";
import { HandlingUnitsTab } from "./handling-units-tab";
import { type InventoryTab, useInventorySections } from "./inventory-sections";
import { KanbanTab } from "./kanban-tab";
import { LocationsTab } from "./locations-tab";
import { MovementsTab } from "./movements-tab";
import { PickingTab } from "./picking-tab";
import { SettingsTab } from "./settings-tab";
import { StockTab } from "./stock-tab";

/**
 * The Inventory module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function InventoryPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: InventoryTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  // A shared device has the Scan page of this app and nothing else.
  if (useSharedDeviceMode()) {
    return (
      <Navigate
        to="/dashboard/workspace/$workspaceId/inventory/scan"
        params={{ workspaceId }}
        replace
      />
    );
  }
  return (
    <AppGate workspaceId={workspaceId} appKey="inventory">
      <PageTitle title={t("inventory:title")} />
      <PageActionsProvider>
        <InventoryFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function InventoryFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: InventoryTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, pages, isLoading } = useInventorySections();
  const { canReadStock } = useWorkspacePermission();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: InventoryTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/inventory",
      params: { workspaceId },
      search: { ...filters, tab: next },
      replace: true,
    });

  // People who only move stock have the Scan page and no tab.
  if (!isLoading && !current && pages.some((page) => page.key === "scan")) {
    return (
      <Navigate
        to="/dashboard/workspace/$workspaceId/inventory/scan"
        params={{ workspaceId }}
        replace
      />
    );
  }

  let body: React.ReactNode;
  if (isLoading) {
    body = <RowsSkeleton />;
  } else if (!current) {
    body = (
      <EmptyState
        icon={<Warehouse aria-hidden />}
        title={t("inventory:noAccess.title")}
        description={t("inventory:noAccess.description")}
      />
    );
  } else {
    const tabProps = {
      workspaceId,
      search,
      onSearchChange: (patch: ModuleSearch) =>
        openTab(current, patchModuleSearch(search, patch)),
    };
    body = (
      <>
        {/* The setup checklist is for people who may read the module. */}
        {current === visible[0] && canReadStock() && (
          <ModuleIntroCard
            module="inventory"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as InventoryTab)}
          />
        )}
        {current === "stock" && <StockTab {...tabProps} />}
        {current === "documents" && <DocumentsTab {...tabProps} />}
        {current === "picking" && <PickingTab {...tabProps} />}
        {current === "movements" && <MovementsTab {...tabProps} />}
        {current === "counts" && <CountsTab {...tabProps} />}
        {current === "locations" && <LocationsTab {...tabProps} />}
        {current === "units" && <HandlingUnitsTab {...tabProps} />}
        {current === "kanban" && <KanbanTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("inventory:title")}
        actions={<PageActionsOutlet />}
      />
      {!isLoading && current && (
        <ViewTabs
          label={t("inventory:title")}
          pageTitle={t("inventory:title")}
          value={current}
          tabs={sections.map(({ key, label, icon }) => ({
            value: key,
            label,
            icon,
            onSelect: () => openTab(key),
          }))}
        />
      )}
      {/* Keyed, so another tab starts at its top. */}
      <div
        key={current}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        data-slot="inventory-content"
      >
        {body}
      </div>
    </Layout>
  );
}
