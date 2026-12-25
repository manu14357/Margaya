import { useNavigate } from "@tanstack/react-router";
import { Barcode } from "lucide-react";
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
import { type LotsTab, useLotsSections } from "./lots-sections";
import { LotListTab } from "./lots-tab";
import { RecallsTab } from "./recalls-tab";
import { SettingsTab } from "./settings-tab";

/**
 * The Lots module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function LotsPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: LotsTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="lots">
      <PageTitle title={t("lots:title")} />
      <PageActionsProvider>
        <LotsFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function LotsFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: LotsTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, isLoading } = useLotsSections();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: LotsTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/lots",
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
        icon={<Barcode aria-hidden />}
        title={t("lots:noAccess.title")}
        description={t("lots:noAccess.description")}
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
            module="lots"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as LotsTab)}
          />
        )}
        {current === "lots" && <LotListTab {...tabProps} />}
        {current === "recalls" && <RecallsTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar title={t("lots:title")} actions={<PageActionsOutlet />} />
      {!isLoading && current && (
        <ViewTabs
          label={t("lots:title")}
          pageTitle={t("lots:title")}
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
        data-slot="lots-content"
      >
        {body}
      </div>
    </Layout>
  );
}
