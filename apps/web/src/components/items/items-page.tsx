import { useNavigate } from "@tanstack/react-router";
import { FileUp, Package, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import {
  PageActionsOutlet,
  PageActionsProvider,
} from "@/components/common/page-actions";
import { ViewTabs } from "@/components/common/view-tabs";
import {
  EmptyState,
  HeaderAction,
  type MoreAction,
  MoreActions,
} from "@/components/maintenance/maintenance-common";
import { ModuleIntroCard } from "@/components/module-help/module-intro-card";
import PageTitle from "@/components/page-title";
import { AppGate } from "@/components/workspace-apps/app-gate";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { CategoriesTab } from "./categories-tab";
import { ImportItemsDialog } from "./import-items-dialog";
import { ItemChangesList } from "./item-changes-slot";
import { ItemFormDialog } from "./item-form-dialog";
import { type ItemsTab, useItemsSections } from "./item-sections";
import { ItemSettingsSection } from "./item-settings-section";
import { ItemsRowsSkeleton } from "./item-ui";
import { ItemsList } from "./items-list";
import type { ItemListFilters } from "./items-list-filters";

export { ITEMS_TABS, type ItemsTab, isItemsTab } from "./item-sections";

/**
 * The Items app: the item master, categories, engineering changes and the
 * app's settings. Each tab shows only for people whose role grants it; the
 * API checks every request again.
 */
export default function ItemsPage({
  workspaceId,
  tab,
  filters,
}: {
  workspaceId: string;
  tab?: ItemsTab;
  /** The Items tab's search and filters, from the address. */
  filters: ItemListFilters;
}) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="items">
      <PageTitle title={t("items:title")} />
      <PageActionsProvider>
        <ItemsFrame workspaceId={workspaceId} tab={tab} filters={filters} />
      </PageActionsProvider>
    </AppGate>
  );
}

function ItemsFrame({
  workspaceId,
  tab,
  filters,
}: {
  workspaceId: string;
  tab?: ItemsTab;
  /** The Items tab's search and filters, from the address. */
  filters: ItemListFilters;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    canCreateItems,
    canUpdateItems,
    canManageItemSettings,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const { sections } = useItemsSections();
  const [creatingItem, setCreatingItem] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [importing, setImporting] = useState(false);

  const visible = sections.map((section) => section.key);
  const current = tab && visible.includes(tab) ? tab : visible[0];
  const mayCreate = !isCheckingPermissions && canCreateItems();
  // An import adds and changes items, so it needs both rights.
  const mayImport = mayCreate && canUpdateItems();
  const mayManage = !isCheckingPermissions && canManageItemSettings();

  const openItem = (itemId: string) =>
    void navigate({
      to: "/dashboard/workspace/$workspaceId/items/item/$itemId",
      params: { workspaceId, itemId },
    });

  // One primary action for the open tab; the rest behind "More actions".
  let action: React.ReactNode = null;
  const more: MoreAction[] = [];
  if (current === "items") {
    if (mayCreate) {
      action = (
        <HeaderAction
          icon={Plus}
          label={t("items:list.new")}
          onClick={() => setCreatingItem(true)}
        />
      );
    }
    if (mayImport) {
      more.push({
        id: "import",
        label: t("items:import.open"),
        icon: FileUp,
        onSelect: () => setImporting(true),
      });
    }
  } else if (current === "categories" && mayManage) {
    action = (
      <HeaderAction
        icon={Plus}
        label={t("items:categories.new")}
        onClick={() => setCreatingCategory(true)}
      />
    );
  }

  let body: React.ReactNode;
  if (isCheckingPermissions) {
    body = <ItemsRowsSkeleton />;
  } else if (!current) {
    body = (
      <EmptyState
        icon={<Package aria-hidden />}
        title={t("items:noAccess.title")}
        description={t("items:noAccess.description")}
      />
    );
  } else {
    body = (
      <>
        {current === visible[0] && (
          <ModuleIntroCard
            module="items"
            workspaceId={workspaceId}
            tabs={visible}
            onOpenTab={(key) =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/items",
                params: { workspaceId },
                search: { tab: key as ItemsTab },
                replace: true,
              })
            }
          />
        )}
        {current === "items" && (
          <ItemsList
            workspaceId={workspaceId}
            filters={filters}
            onFiltersChange={(next) =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/items",
                params: { workspaceId },
                search: { tab, ...next },
                replace: true,
              })
            }
            onCreate={mayCreate ? () => setCreatingItem(true) : undefined}
            canBulkEdit={canUpdateItems()}
          />
        )}
        {current === "categories" && (
          <CategoriesTab
            workspaceId={workspaceId}
            canManage={mayManage}
            creating={creatingCategory}
            onCreatingChange={setCreatingCategory}
          />
        )}
        {current === "changes" && <ItemChangesList workspaceId={workspaceId} />}
        {current === "settings" && (
          <div className="mx-auto w-full max-w-3xl px-4 py-4 md:px-6 md:py-6">
            <ItemSettingsSection
              workspaceId={workspaceId}
              canManage={mayManage}
            />
          </div>
        )}
      </>
    );
  }

  return (
    <Layout>
      <Layout.TopBar
        title={t("items:title")}
        actions={
          action || more.length > 0 ? (
            <div className="flex items-center gap-1.5">
              {action}
              <MoreActions actions={more} />
            </div>
          ) : (
            // The Changes tab brings its own.
            <PageActionsOutlet />
          )
        }
      />
      {!isCheckingPermissions && visible.length > 0 && current && (
        <ViewTabs
          label={t("items:title")}
          pageTitle={t("items:title")}
          value={current}
          tabs={sections.map(({ key, label, icon }) => ({
            value: key,
            label,
            icon,
            onSelect: () =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/items",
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
        data-slot="items-content"
      >
        {body}
      </div>
      {mayCreate && (
        <ItemFormDialog
          workspaceId={workspaceId}
          open={creatingItem}
          onOpenChange={setCreatingItem}
          onSaved={openItem}
        />
      )}
      {mayImport && (
        <ImportItemsDialog
          workspaceId={workspaceId}
          open={importing}
          onOpenChange={setImporting}
        />
      )}
    </Layout>
  );
}
