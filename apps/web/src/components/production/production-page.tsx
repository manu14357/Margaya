import { Navigate, useNavigate } from "@tanstack/react-router";
import { Factory } from "lucide-react";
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
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { AnalysisTab } from "./analysis-tab";
import { BatchesTab } from "./batches-tab";
import { DashboardTab } from "./dashboard-tab";
import { InstructionsTab } from "./instructions-tab";
import { OrdersTab } from "./orders-tab";
import {
  type ProductionTab,
  useProductionSections,
} from "./production-sections";
import { QueueTab } from "./queue-tab";
import { RequestsTab } from "./requests-tab";
import { SettingsTab } from "./settings-tab";

/**
 * The Production module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function ProductionPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: ProductionTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="production">
      <PageTitle title={t("production:title")} />
      <PageActionsProvider>
        <ProductionFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function ProductionFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: ProductionTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, pages, isLoading } = useProductionSections();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: ProductionTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/production",
      params: { workspaceId },
      search: { ...filters, tab: next },
      replace: true,
    });

  // A shared device has the floor pages and no tab.
  if (!isLoading && !current && pages.length > 0) {
    return (
      <Navigate
        to="/dashboard/workspace/$workspaceId/production/floor"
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
        icon={<Factory aria-hidden />}
        title={t("production:noAccess.title")}
        description={t("production:noAccess.description")}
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
        {current === visible[0] && (
          <ModuleIntroCard
            module="production"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as ProductionTab)}
          />
        )}
        {current === "orders" && <OrdersTab {...tabProps} />}
        {current === "queue" && <QueueTab {...tabProps} />}
        {current === "batches" && <BatchesTab {...tabProps} />}
        {current === "requests" && <RequestsTab {...tabProps} />}
        {current === "instructions" && <InstructionsTab {...tabProps} />}
        {current === "dashboard" && <DashboardTab {...tabProps} />}
        {current === "analysis" && <AnalysisTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("production:title")}
        actions={<PageActionsOutlet />}
      />
      {!isLoading && current && (
        <ViewTabs
          label={t("production:title")}
          pageTitle={t("production:title")}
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
        data-slot="production-content"
      >
        {body}
      </div>
    </Layout>
  );
}
