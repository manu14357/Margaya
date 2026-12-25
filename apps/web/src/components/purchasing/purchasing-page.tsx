import { useNavigate } from "@tanstack/react-router";
import { ShoppingCart } from "lucide-react";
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
import { BillsTab } from "./bills/bills-tab";
import { DashboardTab } from "./dashboard-tab";
import { OrdersTab } from "./orders-tab";
import {
  type PurchasingTab,
  usePurchasingSections,
} from "./purchasing-sections";
import { QuotesTab } from "./quotes-tab";
import { RequestsTab } from "./requests-tab";
import { ReturnsTab } from "./returns-tab";
import { SettingsTab } from "./settings-tab";
import { SuppliersTab } from "./suppliers-tab";

/**
 * The Purchasing module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function PurchasingPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: PurchasingTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="purchasing">
      <PageTitle title={t("purchasing:title")} />
      <PageActionsProvider>
        <PurchasingFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function PurchasingFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: PurchasingTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, isLoading } = usePurchasingSections();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: PurchasingTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/purchasing",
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
        icon={<ShoppingCart aria-hidden />}
        title={t("purchasing:noAccess.title")}
        description={t("purchasing:noAccess.description")}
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
            module="purchasing"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as PurchasingTab)}
          />
        )}
        {current === "orders" && <OrdersTab {...tabProps} />}
        {current === "returns" && <ReturnsTab {...tabProps} />}
        {current === "requests" && <RequestsTab {...tabProps} />}
        {current === "suppliers" && <SuppliersTab {...tabProps} />}
        {current === "quotes" && <QuotesTab {...tabProps} />}
        {current === "bills" && <BillsTab {...tabProps} />}
        {current === "dashboard" && <DashboardTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("purchasing:title")}
        actions={<PageActionsOutlet />}
      />
      {!isLoading && current && (
        <ViewTabs
          label={t("purchasing:title")}
          pageTitle={t("purchasing:title")}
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
        data-slot="purchasing-content"
      >
        {body}
      </div>
    </Layout>
  );
}
