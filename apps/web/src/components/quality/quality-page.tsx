import { useNavigate } from "@tanstack/react-router";
import { Plus, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import Layout from "@/components/common/layout";
import {
  PageActionsOutlet,
  PageActionsProvider,
} from "@/components/common/page-actions";
import { ViewTabs } from "@/components/common/view-tabs";
import { ModuleIntroCard } from "@/components/module-help/module-intro-card";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { type ModuleSearch, patchModuleSearch } from "@/lib/module-search";
import { ActionsTab } from "./actions-tab";
import { AddGaugeDialog } from "./add-gauge-dialog";
import { DashboardTab } from "./dashboard-tab";
import { DocumentsTab } from "./documents/documents-tab";
import { GaugesTab } from "./gauges-tab";
import { InspectionsTab } from "./inspection/inspections-tab";
import { IssueFormDialog } from "./issue-form-dialog";
import { IssuesTab } from "./issues-tab";
import { type QualityTab, useQualitySections } from "./quality-sections";
import { QualityEmpty, QualityRowsSkeleton } from "./quality-states";
import { RisksTab } from "./risks/risks-tab";
import { SettingsTab } from "./settings-tab";
import { SpcTab } from "./spc/spc-tab";
import { SuppliersTab } from "./suppliers/suppliers-tab";

export {
  isQualityTab,
  QUALITY_TABS,
  type QualityTab,
} from "./quality-sections";

/**
 * The Quality app: NCRs, their CAPA actions, gauges and calibration, the
 * dashboard and the app's settings. Each tab shows only for people whose
 * role grants it; the API checks every request again.
 */
export default function QualityPage({
  workspaceId,
  tab,
  containment,
  chart,
  search = {},
}: {
  workspaceId: string;
  tab?: QualityTab;
  /** Opens the NCR list filtered, from a dashboard figure. */
  containment?: "uncontained";
  /** The control chart open in the SPC tab. */
  chart?: string;
  /** The documents list's filters in the address. */
  search?: ModuleSearch;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="quality">
      <PageTitle title={t("quality:title")} />
      <PageActionsProvider>
        <QualityFrame
          workspaceId={workspaceId}
          tab={tab}
          containment={containment}
          chart={chart}
          search={search}
        />
      </PageActionsProvider>
    </AppGate>
  );
}

/**
 * The shell's frame: the top bar (with the open tab's one primary action),
 * the underline tab row, then the tab's own toolbar and content.
 */
function QualityFrame({
  workspaceId,
  tab,
  containment,
  chart,
  search,
}: {
  workspaceId: string;
  tab?: QualityTab;
  containment?: "uncontained";
  chart?: string;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canCreateQualityIssues, canUpdateGauges, isCheckingPermissions } =
    useWorkspacePermission();
  const { sections } = useQualitySections();
  const [creatingIssue, setCreatingIssue] = useState(false);
  const [addingGauge, setAddingGauge] = useState(false);

  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];
  const mayCreateIssue = !isCheckingPermissions && canCreateQualityIssues();
  const mayAddGauge = !isCheckingPermissions && canUpdateGauges();

  const openIssue = (issueId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
      params: { workspaceId, issueId },
    });
  const openGauge = (gaugeId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/quality/gauges/$gaugeId",
      params: { workspaceId, gaugeId },
    });

  // One primary action in the top bar, for the open tab; on phones it is
  // its icon, named by its aria-label and tooltip.
  let action: React.ReactNode = null;
  if (current === "issues" && mayCreateIssue) {
    action = (
      <Button
        size="xs"
        className="gap-1"
        aria-label={t("quality:issues.new")}
        data-tip="page.primary"
        onClick={() => setCreatingIssue(true)}
      >
        <Plus aria-hidden className="size-3" />
        <TopBarLabel className="hidden sm:inline">
          {t("quality:issues.new")}
        </TopBarLabel>
      </Button>
    );
  } else if (current === "gauges" && mayAddGauge) {
    action = (
      <Button
        size="xs"
        className="gap-1"
        aria-label={t("quality:gauges.add")}
        data-tip="page.primary"
        onClick={() => setAddingGauge(true)}
      >
        <Plus aria-hidden className="size-3" />
        <TopBarLabel className="hidden sm:inline">
          {t("quality:gauges.add")}
        </TopBarLabel>
      </Button>
    );
  }

  let body: React.ReactNode;
  if (isCheckingPermissions) {
    body = <QualityRowsSkeleton />;
  } else if (!current) {
    body = (
      <QualityEmpty
        icon={<ShieldCheck aria-hidden />}
        title={t("quality:noAccess.title")}
        description={t("quality:noAccess.description")}
      />
    );
  } else {
    body = (
      <>
        {current === visible[0] && (
          <ModuleIntroCard
            module="quality"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality",
                params: { workspaceId },
                search: { tab: key as QualityTab },
                replace: true,
              })
            }
          />
        )}
        {current === "issues" && (
          <IssuesTab
            key={containment ?? ""}
            workspaceId={workspaceId}
            containment={containment}
            onCreate={mayCreateIssue ? () => setCreatingIssue(true) : undefined}
            onOpen={openIssue}
          />
        )}
        {current === "actions" && <ActionsTab workspaceId={workspaceId} />}
        {current === "inspections" && (
          <InspectionsTab workspaceId={workspaceId} />
        )}
        {current === "documents" && (
          <DocumentsTab
            workspaceId={workspaceId}
            search={search}
            onSearchChange={(patch) =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality",
                params: { workspaceId },
                search: {
                  ...patchModuleSearch(search, patch),
                  tab: "documents",
                },
                replace: true,
              })
            }
          />
        )}
        {current === "risks" && <RisksTab workspaceId={workspaceId} />}
        {current === "suppliers" && <SuppliersTab workspaceId={workspaceId} />}
        {current === "spc" && (
          <SpcTab workspaceId={workspaceId} chart={chart} />
        )}
        {current === "gauges" && (
          <GaugesTab
            workspaceId={workspaceId}
            onAdd={mayAddGauge ? () => setAddingGauge(true) : undefined}
            onOpen={openGauge}
          />
        )}
        {current === "dashboard" && <DashboardTab workspaceId={workspaceId} />}
        {current === "settings" && <SettingsTab workspaceId={workspaceId} />}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("quality:title")}
        actions={
          <>
            {action}
            <PageActionsOutlet />
          </>
        }
      />
      {!isCheckingPermissions && visible.length > 0 && current && (
        <ViewTabs
          label={t("quality:title")}
          pageTitle={t("quality:title")}
          value={current}
          tabs={sections.map(({ key, label, icon }) => ({
            value: key,
            label,
            icon,
            onSelect: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality",
                params: { workspaceId },
                search: { tab: key },
                replace: true,
              }),
          }))}
        />
      )}
      {/* Keyed, so another tab starts at its top. */}
      <div
        key={current}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        data-slot="quality-content"
      >
        {body}
      </div>
      {mayCreateIssue && (
        <IssueFormDialog
          workspaceId={workspaceId}
          open={creatingIssue}
          onOpenChange={setCreatingIssue}
          onCreated={openIssue}
        />
      )}
      {mayAddGauge && (
        <AddGaugeDialog
          workspaceId={workspaceId}
          open={addingGauge}
          onOpenChange={setAddingGauge}
          onAdded={openGauge}
        />
      )}
    </Layout>
  );
}
