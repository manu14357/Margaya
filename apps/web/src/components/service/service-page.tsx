import { Navigate, useNavigate } from "@tanstack/react-router";
import { Headset } from "lucide-react";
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
import { InvoicesTab } from "@/components/sales/invoices-tab";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { ContractsTab } from "./contracts-tab";
import { CustomersTab } from "./customers-tab";
import { DispatchTab } from "./dispatch-tab";
import { JobsTab } from "./jobs-tab";
import { PlansTab } from "./plans-tab";
import { ReturnsTab } from "./returns-tab";
import { type ServiceTab, useServiceSections } from "./service-sections";
import { SettingsTab } from "./settings-tab";
import { UnitsTab } from "./units-tab";

/**
 * The Service module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function ServicePage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: ServiceTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="service">
      <PageTitle title={t("service:title")} />
      <PageActionsProvider>
        <ServiceFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function ServiceFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: ServiceTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, pages, isLoading } = useServiceSections();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: ServiceTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/service",
      params: { workspaceId },
      search: { ...filters, tab: next },
      replace: true,
    });

  // A shared device has the floor pages and no tab.
  if (!isLoading && !current && pages.length > 0) {
    return (
      <Navigate
        to="/dashboard/workspace/$workspaceId/service/floor"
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
        icon={<Headset aria-hidden />}
        title={t("service:noAccess.title")}
        description={t("service:noAccess.description")}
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
            module="service"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as ServiceTab)}
          />
        )}
        {current === "jobs" && <JobsTab {...tabProps} />}
        {current === "dispatch" && <DispatchTab {...tabProps} />}
        {current === "units" && <UnitsTab {...tabProps} />}
        {current === "contracts" && <ContractsTab {...tabProps} />}
        {current === "plans" && <PlansTab {...tabProps} />}
        {current === "returns" && <ReturnsTab {...tabProps} />}
        {current === "customers" && <CustomersTab {...tabProps} />}
        {current === "invoices" && <InvoicesTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("service:title")}
        actions={<PageActionsOutlet />}
      />
      {!isLoading && current && (
        <ViewTabs
          label={t("service:title")}
          pageTitle={t("service:title")}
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
        data-slot="service-content"
      >
        {body}
      </div>
    </Layout>
  );
}
