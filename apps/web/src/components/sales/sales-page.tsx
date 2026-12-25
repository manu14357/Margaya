import { useNavigate } from "@tanstack/react-router";
import { Handshake } from "lucide-react";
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
import { CustomersTab } from "./customers-tab";
import { DashboardTab } from "./dashboard-tab";
import { InvoicesTab } from "./invoices-tab";
import { OrdersTab } from "./orders-tab";
import { PipelineTab } from "./pipeline-tab";
import { PricesTab } from "./prices-tab";
import { QuotesTab } from "./quotes-tab";
import { type SalesTab, useSalesSections } from "./sales-sections";
import { SettingsTab } from "./settings-tab";

/**
 * The Sales module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function SalesPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: SalesTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="sales">
      <PageTitle title={t("sales:title")} />
      <PageActionsProvider>
        <SalesFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function SalesFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: SalesTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, isLoading } = useSalesSections();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: SalesTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/sales",
      params: { workspaceId },
      search: { ...filters, tab: next },
      replace: true,
    });

  let body: React.ReactNode;
  if (isLoading) {
    body = <RowsSkeleton />;
  } else if (!current) {
    body = (
      <EmptyState
        icon={<Handshake aria-hidden />}
        title={t("sales:noAccess.title")}
        description={t("sales:noAccess.description")}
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
            module="sales"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as SalesTab)}
          />
        )}
        {current === "orders" && <OrdersTab {...tabProps} />}
        {current === "quotes" && <QuotesTab {...tabProps} />}
        {current === "invoices" && <InvoicesTab {...tabProps} />}
        {current === "customers" && <CustomersTab {...tabProps} />}
        {current === "pipeline" && <PipelineTab {...tabProps} />}
        {current === "prices" && <PricesTab {...tabProps} />}
        {current === "dashboard" && <DashboardTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar title={t("sales:title")} actions={<PageActionsOutlet />} />
      {!isLoading && current && (
        <ViewTabs
          label={t("sales:title")}
          pageTitle={t("sales:title")}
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
        data-slot="sales-content"
      >
        {body}
      </div>
    </Layout>
  );
}
