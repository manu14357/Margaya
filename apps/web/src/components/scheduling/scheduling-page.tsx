import { useNavigate } from "@tanstack/react-router";
import { CalendarRange } from "lucide-react";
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
import { BoardTab } from "./board-tab";
import { CapacityTab } from "./capacity-tab";
import {
  type SchedulingTab,
  useSchedulingSections,
} from "./scheduling-sections";
import { SettingsTab } from "./settings-tab";
import { StaffingTab } from "./staffing-tab";
import { TimelineTab } from "./timeline-tab";

/**
 * The Scheduling module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function SchedulingPage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: SchedulingTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="scheduling">
      <PageTitle title={t("scheduling:title")} />
      <PageActionsProvider>
        <SchedulingFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function SchedulingFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: SchedulingTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, isLoading } = useSchedulingSections();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: SchedulingTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/scheduling",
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
        icon={<CalendarRange aria-hidden />}
        title={t("scheduling:noAccess.title")}
        description={t("scheduling:noAccess.description")}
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
            module="scheduling"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as SchedulingTab)}
          />
        )}
        {current === "timeline" && <TimelineTab {...tabProps} />}
        {current === "board" && <BoardTab {...tabProps} />}
        {current === "staffing" && <StaffingTab {...tabProps} />}
        {current === "capacity" && <CapacityTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("scheduling:title")}
        actions={<PageActionsOutlet />}
      />
      {!isLoading && current && (
        <ViewTabs
          label={t("scheduling:title")}
          pageTitle={t("scheduling:title")}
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
        data-slot="scheduling-content"
      >
        {body}
      </div>
    </Layout>
  );
}
