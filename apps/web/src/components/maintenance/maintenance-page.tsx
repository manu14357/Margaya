import { Link, useNavigate } from "@tanstack/react-router";
import { Download, Megaphone, Plus, Upload, Wrench } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import { ModuleIntroCard } from "@/components/module-help/module-intro-card";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { useExportWorkCenters } from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { toast } from "@/lib/toast";
import { FailureModesTab } from "./failure-modes-tab";
import { KpisTab } from "./kpis-tab";
import { MachinesTab } from "./machines-tab";
import {
  EmptyState,
  HeaderAction,
  type MoreAction,
  MoreActions,
  RowsSkeleton,
} from "./maintenance-common";
import {
  MAINTENANCE_PAGE_ROUTES,
  type MaintenanceTab,
  useMaintenanceSections,
} from "./maintenance-sections";
import { OeeTab } from "./oee-tab";
import { OrderFormDialog } from "./order-form-dialog";
import { OrdersTab } from "./orders-tab";
import { PlansTab } from "./plans-tab";
import { ProcessesTab } from "./processes-tab";
import { SettingsTab } from "./settings-tab";
import { ToolsTab } from "./tools-tab";
import { type WorkCenterDialog, WorkCentersTab } from "./work-centers-tab";

export {
  isMaintenanceTab,
  MAINTENANCE_TABS,
  type MaintenanceTab,
} from "./maintenance-sections";

/** The Maintenance app's home: orders first, then its lists and KPIs. */
export default function MaintenancePage({
  workspaceId,
  tab,
}: {
  workspaceId: string;
  tab: MaintenanceTab;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="maintenance">
      <MaintenanceHome workspaceId={workspaceId} tab={tab} />
    </AppGate>
  );
}

function MaintenanceHome({
  workspaceId,
  tab,
}: {
  workspaceId: string;
  tab: MaintenanceTab;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    canCreateMaintenance,
    canCreateTasks,
    canUpdateMaintenance,
    canManageWorkCenters,
    canManageMachineSignals,
    canUpdateTools,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const { sections, pages, labels: tabLabel } = useMaintenanceSections();
  const onDevice = useSharedDeviceMode();
  const [raising, setRaising] = useState(false);
  const [addingPlan, setAddingPlan] = useState(false);
  const [workCenterDialog, setWorkCenterDialog] =
    useState<WorkCenterDialog>(null);
  const [addingMachine, setAddingMachine] = useState(false);
  const [addingProcess, setAddingProcess] = useState(false);
  const [addingTool, setAddingTool] = useState(false);
  const exportCsv = useExportWorkCenters();

  const visible = sections.map((section) => section.key);
  const current = visible.includes(tab) ? tab : (visible[0] ?? "orders");

  const setTab = (next: MaintenanceTab) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/maintenance",
      params: { workspaceId },
      search: { tab: next },
      replace: true,
    });

  // The open tab's one primary action, then the rest behind "More actions".
  let primary: React.ReactNode = null;
  if (current === "plans") {
    if (canUpdateMaintenance())
      primary = (
        <HeaderAction
          icon={Plus}
          label={t("maintenance:plans.add")}
          onClick={() => setAddingPlan(true)}
        />
      );
  } else if (current === "workCenters") {
    if (canManageWorkCenters())
      primary = (
        <HeaderAction
          icon={Plus}
          label={t("maintenance:workCenters.add")}
          onClick={() => setWorkCenterDialog("add")}
        />
      );
  } else if (current === "machines") {
    if (canManageMachineSignals())
      primary = (
        <HeaderAction
          icon={Plus}
          label={t("maintenance:machines.add")}
          onClick={() => setAddingMachine(true)}
        />
      );
  } else if (current === "processes") {
    if (canManageWorkCenters())
      primary = (
        <HeaderAction
          icon={Plus}
          label={t("maintenance:processes.add")}
          onClick={() => setAddingProcess(true)}
        />
      );
  } else if (current === "tools") {
    if (canUpdateTools())
      primary = (
        <HeaderAction
          icon={Plus}
          label={t("maintenance:tools.add")}
          onClick={() => setAddingTool(true)}
        />
      );
  } else if (canCreateMaintenance() && canCreateTasks() && !onDevice) {
    primary = (
      <HeaderAction
        icon={Plus}
        label={t("maintenance:actions.raise")}
        onClick={() => setRaising(true)}
      />
    );
  }
  const more: MoreAction[] = [];
  if (current === "workCenters") {
    if (canManageWorkCenters())
      more.push({
        id: "import",
        label: t("maintenance:workCenters.import"),
        icon: Upload,
        onSelect: () => setWorkCenterDialog("import"),
      });
    more.push({
      id: "export",
      label: t("maintenance:workCenters.export"),
      icon: Download,
      disabled: exportCsv.isPending,
      onSelect: () =>
        exportCsv.mutate(workspaceId, {
          onError: () => toast.error(t("maintenance:workCenters.exportError")),
        }),
    });
  }
  for (const page of pages) {
    if (onDevice && page.key === "report") continue;
    more.push({
      id: page.key,
      label: page.label,
      icon: page.icon,
      render: (
        <Link to={MAINTENANCE_PAGE_ROUTES[page.key]} params={{ workspaceId }} />
      ),
    });
  }
  const actions = isCheckingPermissions ? undefined : (
    <>
      {primary}
      <MoreActions actions={more} />
    </>
  );

  let body: React.ReactNode;
  if (isCheckingPermissions) {
    body = <RowsSkeleton />;
  } else if (visible.length === 0) {
    body = (
      <EmptyState
        icon={<Wrench aria-hidden />}
        title={t("maintenance:common.noAccessTitle")}
        description={t("maintenance:common.noAccess")}
      />
    );
  } else {
    body = (
      <>
        {/* On the floor a problem is reported, with a target a glove can hit;
            raising orders is office work. */}
        {onDevice && canCreateMaintenance() && (
          <div className="border-border/60 border-b p-3 sm:p-4">
            <Button
              className="h-14 w-full gap-2 text-base sm:h-14 sm:text-base"
              render={
                <Link
                  to={MAINTENANCE_PAGE_ROUTES.report}
                  params={{ workspaceId }}
                />
              }
            >
              <Megaphone aria-hidden />
              {t("maintenance:actions.report")}
            </Button>
          </div>
        )}
        {current === visible[0] && !onDevice && (
          <ModuleIntroCard
            module="maintenance"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) => setTab(key as MaintenanceTab)}
          />
        )}
        {current === "orders" && (
          <OrdersTab
            workspaceId={workspaceId}
            onRaise={() => setRaising(true)}
          />
        )}
        {current === "plans" && (
          <PlansTab
            workspaceId={workspaceId}
            adding={addingPlan}
            onAddingChange={setAddingPlan}
          />
        )}
        {current === "workCenters" && (
          <WorkCentersTab
            workspaceId={workspaceId}
            dialog={workCenterDialog}
            onDialogChange={setWorkCenterDialog}
          />
        )}
        {current === "machines" && (
          <MachinesTab
            workspaceId={workspaceId}
            adding={addingMachine}
            onAddingChange={setAddingMachine}
          />
        )}
        {current === "processes" && (
          <ProcessesTab
            workspaceId={workspaceId}
            adding={addingProcess}
            onAddingChange={setAddingProcess}
          />
        )}
        {current === "failureModes" && (
          <FailureModesTab workspaceId={workspaceId} />
        )}
        {current === "tools" && (
          <ToolsTab
            workspaceId={workspaceId}
            adding={addingTool}
            onAddingChange={setAddingTool}
          />
        )}
        {current === "kpis" && <KpisTab workspaceId={workspaceId} />}
        {current === "oee" && <OeeTab workspaceId={workspaceId} />}
        {current === "settings" && <SettingsTab workspaceId={workspaceId} />}
      </>
    );
  }

  return (
    <>
      <PageTitle title={`${tabLabel[current]} · ${t("maintenance:title")}`} />
      <Layout>
        <Layout.TopBar title={t("maintenance:title")} actions={actions} />
        {!isCheckingPermissions && visible.length > 0 && (
          <Layout.ViewTabs
            label={t("maintenance:tabs.label")}
            value={current}
            tabs={sections.map(({ key, label, icon }) => ({
              value: key,
              label,
              icon,
              onSelect: () => setTab(key),
            }))}
          />
        )}
        {/* Keyed, so another tab starts at its top. */}
        <Layout.Content key={current}>{body}</Layout.Content>
      </Layout>
      <OrderFormDialog
        workspaceId={workspaceId}
        open={raising}
        onOpenChange={setRaising}
        onSaved={(id) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/maintenance/orders/$orderId",
            params: { workspaceId, orderId: id },
          })
        }
      />
    </>
  );
}
