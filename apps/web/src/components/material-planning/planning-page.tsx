import { useNavigate } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";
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
import { ForecastTab } from "./forecast-tab";
import { GridsTab } from "./grids-tab";
import { OutboundTab } from "./outbound-tab";
import { PlannedTab } from "./planned-tab";
import { type PlanningTab, usePlanningSections } from "./planning-sections";
import { RunsTab } from "./runs-tab";
import { SettingsTab } from "./settings-tab";
import { WorklistTab } from "./worklist-tab";

/**
 * The Planning app: what to make and buy, and when. Each tab shows only for
 * people whose role grants it; the API checks every request again.
 */
export default function PlanningPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: PlanningTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="planning">
      <PageTitle title={t("planning:title")} />
      <PageActionsProvider>
        <PlanningFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function PlanningFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: PlanningTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, isLoading } = usePlanningSections(workspaceId);
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: PlanningTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/planning",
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
        icon={<ListChecks aria-hidden />}
        title={t("planning:noAccess.title")}
        description={t("planning:noAccess.description")}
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
            module="planning"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as PlanningTab)}
          />
        )}
        {current === "worklist" && <WorklistTab {...tabProps} />}
        {current === "planned" && <PlannedTab {...tabProps} />}
        {current === "grids" && <GridsTab {...tabProps} />}
        {current === "forecast" && <ForecastTab {...tabProps} />}
        {current === "outbound" && <OutboundTab {...tabProps} />}
        {current === "runs" && <RunsTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("planning:title")}
        actions={<PageActionsOutlet />}
      />
      {!isLoading && current && (
        <ViewTabs
          label={t("planning:title")}
          pageTitle={t("planning:title")}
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
        data-slot="planning-content"
      >
        {body}
      </div>
    </Layout>
  );
}
