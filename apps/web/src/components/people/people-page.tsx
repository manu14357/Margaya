import { Navigate, useNavigate } from "@tanstack/react-router";
import { Users } from "lucide-react";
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
import { AbsencesTab } from "./absences-tab";
import { AttendanceTab } from "./attendance-tab";
import { ContractorsTab } from "./contractors-tab";
import { type PeopleTab, usePeopleSections } from "./people-sections";
import { PeopleTab as PeopleListTab } from "./people-tab";
import { SettingsTab } from "./settings-tab";
import { SkillsTab } from "./skills-tab";
import { SuggestionsTab } from "./suggestions-tab";
import { WeeksTab } from "./weeks-tab";

/**
 * The People module. Each tab shows only for people whose role grants it; the
 * API checks every request again. A tab puts its buttons in the top bar with
 * <PageActions>.
 */
export default function PeoplePage({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: PeopleTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="people">
      <PageTitle title={t("people:title")} />
      <PageActionsProvider>
        <PeopleFrame workspaceId={workspaceId} tab={tab} search={search} />
      </PageActionsProvider>
    </AppGate>
  );
}

function PeopleFrame({
  workspaceId,
  tab,
  search,
}: {
  workspaceId: string;
  tab?: PeopleTab;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { sections, pages, isLoading } = usePeopleSections();
  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  const openTab = (next: PeopleTab, filters: ModuleSearch = {}) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/people",
      params: { workspaceId },
      search: { ...filters, tab: next },
      replace: true,
    });

  // A shared device has the floor pages and no tab.
  if (!isLoading && !current && pages.length > 0) {
    return (
      <Navigate
        to="/dashboard/workspace/$workspaceId/people/clock"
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
        icon={<Users aria-hidden />}
        title={t("people:noAccess.title")}
        description={t("people:noAccess.description")}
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
            module="people"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => openTab(key as PeopleTab)}
          />
        )}
        {current === "people" && <PeopleListTab {...tabProps} />}
        {current === "skills" && <SkillsTab {...tabProps} />}
        {current === "absences" && <AbsencesTab {...tabProps} />}
        {current === "attendance" && <AttendanceTab {...tabProps} />}
        {current === "weeks" && <WeeksTab {...tabProps} />}
        {current === "contractors" && <ContractorsTab {...tabProps} />}
        {current === "suggestions" && <SuggestionsTab {...tabProps} />}
        {current === "settings" && <SettingsTab {...tabProps} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("people:title")}
        actions={<PageActionsOutlet />}
      />
      {!isLoading && current && (
        <ViewTabs
          label={t("people:title")}
          pageTitle={t("people:title")}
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
        data-slot="people-content"
      >
        {body}
      </div>
    </Layout>
  );
}
