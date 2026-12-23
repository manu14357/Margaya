import { useNavigate } from "@tanstack/react-router";
import { Coins, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import { ViewTabs } from "@/components/common/view-tabs";
import { ModuleIntroCard } from "@/components/module-help/module-intro-card";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { BillingTab } from "./billing-tab";
import { CostingExportsTab } from "./costing-exports-tab";
import { CostingProjectsTab } from "./costing-projects-tab";
import { CostingRatesTab } from "./costing-rates-tab";
import { type CostingTab, useCostingSections } from "./costing-sections";
import { CostingSettingsSection } from "./costing-settings-section";
import { CostingEmpty, CostingRowsSkeleton } from "./costing-states";
import { ExpensesTab } from "./expenses-tab";
import { PriceVarianceTab } from "./price-variance-tab";
import { ValuationTab } from "./valuation-tab";

export {
  COSTING_TABS,
  type CostingTab,
} from "./costing-sections";

/**
 * The Costing app: projects with budget against actual, expense claims,
 * rates, exports and the app's settings. Each tab shows only for people
 * whose role grants it; the API checks every request again.
 */
export default function CostingPage({
  workspaceId,
  tab,
}: {
  workspaceId: string;
  tab?: CostingTab;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="costing">
      <PageTitle title={t("costing:title")} />
      <CostingScreen workspaceId={workspaceId} tab={tab} />
    </AppGate>
  );
}

function CostingScreen({
  workspaceId,
  tab,
}: {
  workspaceId: string;
  tab?: CostingTab;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canManageCostRates, canCreateExpenses, isCheckingPermissions } =
    useWorkspacePermission();
  const { sections } = useCostingSections();
  // The tab's create dialog, opened from the top bar.
  const [adding, setAdding] = useState<"expense" | "rate" | null>(null);

  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];

  let action: { label: string; open: () => void } | null = null;
  if (!isCheckingPermissions && current === "expenses" && canCreateExpenses()) {
    action = {
      label: t("costing:expenses.add"),
      open: () => setAdding("expense"),
    };
  } else if (
    !isCheckingPermissions &&
    current === "rates" &&
    canManageCostRates()
  ) {
    action = { label: t("costing:rates.add"), open: () => setAdding("rate") };
  }

  let body: React.ReactNode;
  if (isCheckingPermissions) {
    body = <CostingRowsSkeleton />;
  } else if (!current) {
    body = (
      <CostingEmpty
        icon={<Coins aria-hidden />}
        title={t("costing:noAccess.title")}
        description={t("costing:noAccess.description")}
      />
    );
  } else {
    body = (
      <>
        {current === visible[0] && (
          <ModuleIntroCard
            module="costing"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/costing",
                params: { workspaceId },
                search: { tab: key as CostingTab },
                replace: true,
              })
            }
          />
        )}
        {current === "projects" && (
          <CostingProjectsTab workspaceId={workspaceId} />
        )}
        {current === "expenses" && (
          <ExpensesTab
            workspaceId={workspaceId}
            adding={adding === "expense"}
            onAddingChange={(open) => setAdding(open ? "expense" : null)}
          />
        )}
        {current === "rates" && (
          <CostingRatesTab
            workspaceId={workspaceId}
            adding={adding === "rate"}
            onAddingChange={(open) => setAdding(open ? "rate" : null)}
          />
        )}
        {current === "variance" && (
          <PriceVarianceTab workspaceId={workspaceId} />
        )}
        {current === "valuation" && <ValuationTab workspaceId={workspaceId} />}
        {current === "exports" && (
          <CostingExportsTab workspaceId={workspaceId} />
        )}
        {current === "billing" && <BillingTab workspaceId={workspaceId} />}
        {current === "settings" && (
          <div className="mx-auto w-full max-w-3xl p-4 sm:p-6">
            <CostingSettingsSection
              workspaceId={workspaceId}
              canManage
              showTitle={false}
            />
          </div>
        )}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("costing:title")}
        actions={
          action ? (
            <Button
              variant="outline"
              size="xs"
              className="gap-1"
              aria-label={action.label}
              title={action.label}
              data-tip="page.primary"
              onClick={action.open}
            >
              <Plus className="size-3" aria-hidden />
              <span className="max-sm:sr-only">{action.label}</span>
            </Button>
          ) : undefined
        }
      />
      {!isCheckingPermissions && current && (
        <ViewTabs
          label={t("costing:tabs.label")}
          value={current}
          tabs={sections.map(({ key, label, icon }) => ({
            value: key,
            label,
            icon,
            onSelect: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/costing",
                params: { workspaceId },
                search: { tab: key },
                replace: true,
              }),
          }))}
        />
      )}
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
        data-slot="costing-content"
      >
        {body}
      </div>
    </Layout>
  );
}
